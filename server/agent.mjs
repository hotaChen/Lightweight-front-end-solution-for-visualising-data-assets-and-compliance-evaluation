import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const serverDir = dirname(fileURLToPath(import.meta.url))
const projectRoot = dirname(serverDir)
const MAX_MESSAGES = 24
const MAX_ACTIVE = 3
let activeRequests = 0

const systemPrompt = `你是数据资产与合规分析工作台助手，用中文沟通。输入包含用户历史和最后一条请求。根据需求的对象与数据来源自主选择工具，先查证再回答。
资产登记口径（多少表、表等级分布）用 open_workspace_module 的 overview；业务域或名称目录用 catalog；资产风险排名用 risk；关系用 lineage。风险接血缘时使用 risk 返回的 topAssetId，并沿用同一筛选范围。并列结果可能存在。
已保存的字段级分类、待复核数量、分库分表用 query_classifications。只问待复核的数量或分组时，传 need_review=true，范围过滤与分组各自设置；复核与无需复核的对比才不加该过滤。追问只改变分组时沿用之前的筛选条件。一次工具调用足以取得所需结果时停止调用。新字段需要明确业务含义，且只接受模拟或脱敏画像；没有含义时先追问。
本机 SQLite 扫描进度用 read_scan_runs，远程分类任务历史用 chart_backend_jobs。一次请求涉及多种分析时分别调用相应工具，并保留每项结果。
工具可能只提供成功标志，资产名称、结果明细和未经授权的计数只在本地卡片展示。只引用工具明确返回的数值；不要猜测。图表就绪时指向卡片。工具失败时如实说明并停止重复尝试。
不得提交、更改、取消已提交任务。需要批量分类时通过分类工作台链接引导用户选择范围、预览和确认。不得执行代码或文件操作。`

export function validateMessages(payload) {
  const messages = payload?.messages
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > MAX_MESSAGES) {
    throw Object.assign(new Error(`messages 必须包含 1–${MAX_MESSAGES} 条对话消息，请新建对话后重试`), { status: 400 })
  }
  const history = messages.map(message => {
    if (!message || !['user', 'assistant'].includes(message.role) || typeof message.content !== 'string' || !message.content.trim() || message.content.length > 8000) {
      throw Object.assign(new Error('对话消息格式不正确'), { status: 400 })
    }
    return { role: message.role, content: message.content }
  })
  if (history.at(-1).role !== 'user') throw Object.assign(new Error('最后一条对话必须来自用户'), { status: 400 })
  return history
}

export function classificationFromEvents(events) {
  // Metadata comes from our trusted tool, never from model prose.
  return events.filter(event => event.type === 'tool/result' && !event.data?.message?.isError)
    .map(event => event.data?.meta?.classification)
    .filter(result => result?.code === 200 && result.data && result.data.level !== 'UNKNOWN')
    .at(-1)?.data || null
}

export function queryFromEvents(events) {
  return events.filter(event => event.type === 'tool/result' && !event.data?.message?.isError)
    .map(event => event.data?.meta?.classifications)
    .filter(value => value && Array.isArray(value.rows))
    .at(-1) || null
}

export async function runAgentChat(payload, { signal } = {}) {
  const history = validateMessages(payload)
  if (!process.env.DEEPSEEK_API_KEY?.trim()) throw Object.assign(new Error('Agent 服务尚未配置 DEEPSEEK_API_KEY'), { status: 503 })
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major < 24 || (major === 24 && minor < 9)) throw Object.assign(new Error('官方 Harness 需要 Node.js >=24.9，请使用 npm run api 启动项目内 Node 24 运行时'), { status: 503 })
  if (activeRequests >= MAX_ACTIVE) throw Object.assign(new Error('Agent 正忙，请稍后重试'), { status: 429 })
  activeRequests += 1
  let home
  let harness
  let timer
  let abort
  try {
    const { DeepSeekHarness } = await import('@deepseek-ai/dsh-sdk-client')
    home = await mkdtemp(join(tmpdir(), 'cxcy-harness-'))
    harness = new DeepSeekHarness({
      profile: 'sdk-minimal', dshHome: home, cwd: home, processCwd: projectRoot,
      patches: [join(serverDir, 'harness-profile.cordis.patch.yml')],
      provider: 'deepseek-official', model: process.env.DEEPSEEK_MODEL || 'deepseek-flash',
      maxTokens: 4096, initializeTimeoutMs: 30000, requestTimeoutMs: 120000,
      env: { ...process.env, DSH_HOME: home, DSH_SYSTEM_PROMPT: systemPrompt },
    })
    // A local SDK timeout does not stop the runtime; close() actually reaps it.
    const deadline = new Promise((_, reject) => {
      abort = () => { void harness.close().catch(() => {}); reject(Object.assign(new Error('Agent 请求已取消'), { status: 499 })) }
      signal?.addEventListener('abort', abort, { once: true })
      timer = setTimeout(() => { void harness.close().catch(() => {}); reject(Object.assign(new Error('Agent 请求超时，请稍后重试'), { status: 504 })) }, 120000)
      if (signal?.aborted) abort()
    })
    const result = await Promise.race([harness.run(`请处理以下对话中的最后一条用户消息：\n${JSON.stringify(history.filter(message => message.role === 'user'))}`), deadline])
    if (result.finishReason === 'error' || !result.finalResponse) throw Object.assign(new Error('Harness 未完成回复，请检查模型配置与服务连接'), { status: 502 })
    const workspaces = result.events.filter(event => event.type === 'tool/result' && !event.data?.message?.isError)
      .map(event => event.data?.meta?.workspace).filter(Boolean)
    const callNames = new Map(result.events.filter(event => event.type === 'tool/call').map(event => [event.data.callId, event.data.name]))
    const tools = result.events.filter(event => event.type === 'tool/result').map(event => ({
      name: callNames.get(event.data?.message?.toolCallId) ?? 'unknown',
      ok: !event.data?.message?.isError,
    }))
    return { tools, message: result.finalResponse, result: classificationFromEvents(result.events), query: queryFromEvents(result.events), workspace: workspaces.at(-1) || null, workspaces, engine: 'deepseek-harness-sdk' }
  } finally {
    clearTimeout(timer)
    if (abort) signal?.removeEventListener('abort', abort)
    try { await harness?.close() } finally {
      activeRequests -= 1
      if (home) await rm(home, { recursive: true, force: true })
    }
  }
}
