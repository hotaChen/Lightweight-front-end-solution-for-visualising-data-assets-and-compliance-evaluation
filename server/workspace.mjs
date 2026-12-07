export const modules = Object.freeze({
  overview: '/overview', risk: '/risk', lineage: '/lineage', catalog: '/catalog',
  evaluation: '/evaluation', navigation: '/design-system', classification: '/rag',
  database: '/database',
})

async function read(url, signal, role) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json', ...(role ? { 'X-Demo-Role': role } : {}) },
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)].filter(Boolean)),
  })
  if (!response.ok) throw new Error(`后端接口返回 HTTP ${response.status}`)
  return response.json().catch(() => { throw new Error('后端响应不是有效 JSON') })
}

async function assetSnapshot(signal) {
  const scanService = process.env.DATABASE_SCAN_PROXY_TARGET?.replace(/\/$/, '')
  const snapshotUrl = process.env.PLATFORM_SNAPSHOT_URL || (scanService
    ? `${scanService}/api/platform?fields=none`
    : `http://127.0.0.1:${process.env.API_PORT || 8787}/api/platform`)
  const snapshot = await read(snapshotUrl, signal)
  if (!Array.isArray(snapshot.tables)) throw new Error('资产接口格式不正确')
  return { tables: snapshot.tables, source: scanService && !process.env.PLATFORM_SNAPSHOT_URL ? '数据库扫描结果' : '平台资产接口' }
}

export async function workspaceModule(name, signal, filters = {}) {
  if (!Object.hasOwn(modules, name)) throw new Error('未知工作台模块')
  const result = { module: name, href: modules[name] }
  if (!['overview','risk','lineage','catalog'].includes(name)) return result
  const snapshot = await assetSnapshot(signal)
  const { query, level, assetId } = filters
  if (level && !['核心','敏感','内部','公开'].includes(level)) throw new Error('不支持的资产等级')
  if (query && query.length > 128) throw new Error('搜索词过长')
  const tables = snapshot.tables.filter(table => (!level || table.level === level)
    && (!query || [table.name, table.cnName, table.domain].some(value => String(value).toLowerCase().includes(query.toLowerCase()))))
  const counts = new Map()
  const add = key => counts.set(key, (counts.get(key) || 0) + 1)
  for (const table of tables) {
    if (name === 'overview') add(table.level || '未知')
    if (name === 'risk') add(table.compliance || '未知')
    if (name === 'catalog') add(level ? table.name : table.domain || '未知')
  }
  const total = tables.length
  const fieldTotal = tables.reduce((sum, table) => sum + (table.fieldCount || 0), 0)
  const labels = { overview: '资产等级分布', risk: '资产合规状态', catalog: '业务域资产分布', lineage: '血缘关系概览' }
  if (name === 'lineage') {
    if (assetId) {
      const target = assetId === '@highest-risk'
        ? [...tables].sort((a,b) => b.riskScore - a.riskScore)[0]
        : snapshot.tables.find(table => table.id === assetId)
      if (!target) throw new Error('资产不存在')
      const upstream = target.upstream?.length || 0
      const downstream = target.downstream?.length || 0
      return { ...result, href: '/lineage?id=' + encodeURIComponent(target.id),
        title: target.name + ' · 血缘关系', source: snapshot.source,
        lineage: { center: target.name,
          upstream: (target.upstream || []).map(id => snapshot.tables.find(table => table.id === id)?.name || id),
          downstream: (target.downstream || []).map(id => snapshot.tables.find(table => table.id === id)?.name || id) },
        note: upstream + downstream ? '打开详情查看实际关系图' : '当前资产尚未登记上下游血缘关系。',
        rows: [{label:'上游',value:upstream},{label:'下游',value:downstream}] }
    }
    counts.set('资产表', tables.length)
    counts.set('已登记关系', tables.reduce((sum, table) => sum + (table.downstream?.length || 0), 0))
  }
  const ranked = name === 'risk' ? [...tables].sort((a,b) => b.riskScore - a.riskScore) : []
  const top = ranked[0]
  return { ...result, title: level && name === 'catalog' ? level + '资产按表统计' : labels[name], source: snapshot.source,
    note: [level && ('等级：' + level), query && ('搜索：' + query)].filter(Boolean).join(' · '),
    total, fieldTotal,
    ...(top ? { topAsset: { id: top.id, name: top.name, score: top.riskScore },
      ranking: ranked.slice(0, 10).map(table => ({ label: table.name, value: table.riskScore })),
      topTies: ranked.filter(table => table.riskScore === top.riskScore).length } : {}),
    rows: [...counts].map(([label,value]) => ({ label,value })) }
}

export async function localScanChart(signal) {
  const base = process.env.DATABASE_SCAN_PROXY_TARGET?.replace(/\/$/, '')
  if (!base) throw new Error('未配置本地扫描服务')
  const jobs = await read(base + '/api/scans', signal)
  if (!Array.isArray(jobs) || jobs.some(job => typeof job?.status !== 'string')) throw new Error('扫描任务返回格式异常')
  const counts = new Map()
  for (const job of jobs) counts.set(job.status, (counts.get(job.status) || 0) + 1)
  const latest = jobs[0]
  return {
    module: 'database', href: '/database', title: '数据库扫描任务状态',
    source: '本地扫描服务 · 最近 ' + jobs.length + ' 次',
    note: latest ? '最近一次 ' + latest.status + ' · 已完成 ' + latest.success_tables + '/' + latest.total_tables + ' 张表' : '暂无扫描记录',
    rows: [...counts].map(([label, value]) => ({ label, value })),
  }
}

export async function backendServiceStatus(signal) {
  const base = process.env.AGENT_BFF_BASE_URL?.trim().replace(/\/$/, '')
  if (!base) return { state: 'unconfigured' }
  try {
    const result = await read(base + '/api/system/status', signal, 'submitter')
    if (typeof result?.ready !== 'boolean' || !Array.isArray(result.modes)) return { state: 'invalid' }
    return { state: result.ready ? 'online' : 'unavailable' }
  } catch {
    return { state: 'offline' }
  }
}

export async function backendJobsChart(signal) {
  const base = process.env.AGENT_BFF_BASE_URL?.trim().replace(/\/$/, '')
  if (!base) throw Object.assign(new Error('尚未配置 Agent BFF 地址'), { status: 503 })
  const data = await read(`${base}/api/jobs?limit=50`, signal, 'submitter')
  if (!Array.isArray(data.items) || data.items.some(job => typeof job?.status !== 'string')) throw new Error('任务列表格式不符合 BFF 规范')
  const counts = new Map()
  for (const job of data.items) counts.set(job.status, (counts.get(job.status) || 0) + 1)
  return { title: '任务状态分布', source: `Agent BFF · 本页 ${data.items.length} 条任务`, rows: [...counts].map(([label, value]) => ({ label, value })) }
}
