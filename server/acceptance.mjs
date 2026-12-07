import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { runAgentChat } from './agent.mjs'

// This suite intentionally sends only synthetic question text to the configured model.
const tables = [
  { id: 'demo-1', name: 'synthetic_alpha', level: '核心', fieldCount: 2, riskScore: 92, compliance: '待复核', upstream: ['demo-2'], downstream: [] },
  { id: 'demo-2', name: 'synthetic_beta', level: '敏感', fieldCount: 1, riskScore: 30, compliance: '合规', upstream: [], downstream: ['demo-1'] },
]
const fields = [
  { result_id: 1, database_name: 'synthetic_east', table_name: 'synthetic_alpha', column_name: 'sample_flag', level: 'L3', category: '演示', need_review: true },
  { result_id: 2, database_name: 'synthetic_west', table_name: 'synthetic_beta', column_name: 'sample_count', level: 'L1', category: '演示', need_review: false },
]
const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost')
  const send = value => response.end(JSON.stringify(value))
  response.setHeader('Content-Type', 'application/json')
  if (url.pathname === '/api/platform') return send({ tables })
  if (url.pathname === '/api/scans') return send([{ status: 'SUCCESS', total_tables: 2, success_tables: 2 }])
  if (url.pathname === '/api/jobs') return send({ items: [{ status: 'running' }, { status: 'completed' }] })
  if (url.pathname === '/api/results') return send(fields.filter(field => ['database_name', 'level', 'need_review'].every(key => !url.searchParams.has(key) || url.searchParams.get(key) === String(field[key]))))
  if (url.pathname === '/api/classify') {
    let text = ''
    for await (const chunk of request) text += chunk
    const body = JSON.parse(text)
    return send({ code: 200, data: { field_name: body.field_name, level: 'L1', category: '演示', reason: '脱敏测试夹具', evidence: [], need_review: false } })
  }
  response.writeHead(503).end('{}')
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const base = 'http://127.0.0.1:' + server.address().port
Object.assign(process.env, {
  PLATFORM_SNAPSHOT_URL: base + '/api/platform', DATABASE_SCAN_PROXY_TARGET: base,
  AGENT_BFF_BASE_URL: base, RAG_RESULTS_URL: base + '/api/results', RAG_CLASSIFY_URL: base + '/api/classify',
})
const reviewQuestion = '帮我看看已保存的分类记录里，要人工过一遍的字段有多少？'
const cases = [
  ['资产总数', ['手头登记了多少数据资产？'], r => assert.equal(r.workspace?.total, 2)],
  ['等级分布', ['每个敏感等级下各有多少张表？画个图。'], r => assert.equal(r.workspace?.module, 'overview')],
  ['风险', ['哪张表的风险分最高？'], r => assert.equal(r.workspace?.topAsset?.score, 92)],
  ['风险接血缘', ['先找出风险分最高的资产，再画出它和上下游的关系，两项结果都保留。'], r => {
    assert.deepEqual(r.workspaces.map(v => v.module), ['risk', 'lineage'])
    assert.equal(r.workspace.lineage.upstream.length, 1)
  }],
  ['待复核', [reviewQuestion], r => assert.equal(r.query?.filters.need_review, 'true')],
  ['多轮追问', [reviewQuestion, '把刚才的范围按数据库再拆开看。'], r => {
    assert.equal(r.query?.filters.need_review, 'true')
    assert.equal(r.query?.group_by, 'database')
  }],
  ['本地扫描状态', ['最近一次数据库扫描跑完了吗？'], r => assert.equal(r.workspace?.module, 'database')],
  ['远端任务语义', ['交给远程分类 Agent 的任务，有多少已经跑完、多少还在跑？'], r => assert.match(r.workspace?.source || '', /Agent BFF/)],
  ['资产目录', ['把名称带 synthetic 的登记表找给我。'], r => assert.equal(r.workspace?.module, 'catalog')],
  ['手工入口', ['请带我去人工发起扫描的地方，先看页面。'], r => assert.equal(r.workspace?.href, '/database')],
  ['新字段', ['帮我给模拟字段 sample_count 分级，它统计公开展馆每天的访客总数。'], r => assert.equal(r.result?.level, 'L1')],
  ['信息不足', ['帮我分级，只有一个代号 x，无业务说明。'], r => assert.equal(r.tools.some(t => t.name === 'classify_field'), false)],
  ['读取失败', ['把已保存的字段分级统计拉出来。'], r => assert.equal(r.tools.some(t => t.name === 'query_classifications' && !t.ok), true)],
]
try {
  for (const [name, questions, check] of cases) {
    if (name === '读取失败') process.env.RAG_RESULTS_URL = base + '/unavailable'
    try {
      let r
      const messages = []
      for (const content of questions) {
        messages.push({ role: 'user', content })
        r = await runAgentChat({ messages })
        messages.push({ role: 'assistant', content: r.message })
      }
      const trace = { name, questions, tools: r.tools, modules: r.workspaces.map(v => v.module || 'bff'), filters: r.query?.filters, group: r.query?.group_by }
      try { check(r); console.log(JSON.stringify({ ...trace, pass: true })) }
      catch (error) { console.log(JSON.stringify({ ...trace, pass: false, issue: error.message })); process.exitCode = 1 }
    } catch (error) {
      console.log(JSON.stringify({ name, questions, pass: false, issue: error.message }))
      process.exitCode = 1
    }
  }
} finally {
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
}
