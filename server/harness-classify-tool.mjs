import { defineTool } from '@deepseek-ai/dsh-tools'
import { workspaceModule, backendJobsChart, localScanChart } from './workspace.mjs'

export const name = 'cxcy-classification-tools'
export const inject = ['tools']

export async function queryClassificationResults(args, { fetchImpl = fetch, signal, endpoint = process.env.RAG_RESULTS_URL || 'http://127.0.0.1:8000/api/results' } = {}) {
  const pageSize = 200
  const maxRows = 5000
  const filters = Object.fromEntries(['database_name', 'table_name', 'column_name', 'level', 'category', 'need_review'].filter(key => args[key] !== undefined && args[key] !== '').map(key => [key, String(args[key])]))
  const allRows = []
  const dimensions = ['level', 'category', 'review', 'database', 'table']
  const groupBy = dimensions.includes(args.group_by) ? args.group_by : args.need_review === undefined ? 'level' : 'review'
  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const params = new URLSearchParams({ ...filters, limit: String(pageSize), offset: String(offset) })
    const response = await fetchImpl(`${endpoint}?${params}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.any([signal, AbortSignal.timeout(30000)].filter(Boolean)) })
    const rows = await response.json().catch(() => null)
    if (!response.ok) {
      if (response.status >= 500) throw new Error('分类结果库暂时不可用（服务端数据库连接失败），请检查结果库服务和 TARGET_DATABASE_URL')
      throw new Error(`Classification results query failed (HTTP ${response.status})`)
    }
    if (!Array.isArray(rows)) throw new Error('分类结果查询接口返回格式异常')
    allRows.push(...rows)
    if (rows.length < pageSize) break
  }
  const countBy = key => allRows.reduce((counts, row) => { const label = String(row[key] ?? '未知'); counts[label] = (counts[label] || 0) + 1; return counts }, {})
  return { rows: allRows.slice(0, 100), total: allRows.length, returned: Math.min(allRows.length, 100), truncated: allRows.length >= maxRows, by_level: countBy('level'), by_category: countBy('category'), by_review: countBy('need_review'), by_table: countBy('table_name'), by_database: countBy('database_name'), group_by: groupBy, filters }
}

export function apply(ctx) {
  ctx.tools.guard(exec => ['classify_field', 'query_classifications', 'open_workspace_module', 'chart_backend_jobs', 'read_scan_runs'].includes(exec.name) ? undefined : 'Only workspace tools are enabled')
  ctx.tools.register(defineTool({
    name: 'open_workspace_module',
    description: 'Analyze the registered asset inventory or show a manual workspace link. overview: total managed tables and fields, or table counts grouped by sensitivity tier. catalog: discover tables by name or business domain, optionally narrowed to one tier. risk: rank risky assets and show compliance. lineage: show dependencies, optionally for an opaque target from risk. database, evaluation, navigation and classification only open manual pages. This tool does not query saved RAG field results or task history.',
    parameters: {
      module: { type: 'string', required: true, description: 'overview, catalog, risk, lineage, database, evaluation, navigation, classification' },
      query: { type: 'string', description: 'Optional public or synthetic asset/domain search term if explicitly supplied. Never invent private identifiers.' },
      level: { type: 'string', description: 'Optional level filter: 核心, 敏感, 内部, 公开' },
      assetId: { type: 'string', description: 'Opaque target token returned by risk, for the same filter scope' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify({
        module: value.module,
        chartReady: Array.isArray(value.rows),
        ...(value.module === 'overview' ? {
          tableCount: value.total,
          fieldCount: value.fieldTotal,
          gradeCounts: ['核心', '敏感', '内部', '公开'].map(label => ({ label, value: value.rows.find(row => row.label === label)?.value || 0 })),
        } : {}),
        topAssetId: value.topAsset ? '@highest-risk' : undefined,
        hasLineage: value.module === 'lineage' && value.rows?.some(row => row.label === '上游' || row.label === '下游')
          ? value.rows.some(row => row.value > 0) : undefined,
      }) }],
      presentationMeta: (_args, value) => ({ workspace: value }),
    },
    execute: (args, exec) => workspaceModule(args.module, exec.signal, args),
  }))
  ctx.tools.register(defineTool({
    name: 'chart_backend_jobs',
    description: 'Read Agent BFF classification task history and chart statuses. For remote classification jobs, not local SQLite scan runs.',
    parameters: {},
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: () => [{ type: 'text', text: '{"chartReady":true,"source":"agent_bff"}' }],
      presentationMeta: (_args, value) => ({ workspace: value }),
    },
    execute: (_args, exec) => backendJobsChart(exec.signal),
  }))
  ctx.tools.register(defineTool({
    name: 'read_scan_runs',
    description: 'Read progress and recent run status for local database scans and show a status chart. Read only. For starting a new scan open the manual database workspace; for Agent BFF classification jobs use chart_backend_jobs.',
    parameters: {},
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: () => [{ type: 'text', text: '{"chartReady":true,"source":"local_scan"}' }],
      presentationMeta: (_args, value) => ({ workspace: value }),
    },
    execute: (_args, exec) => localScanChart(exec.signal),
  }))
  ctx.tools.register(defineTool({
    name: 'classify_field',
    description: 'Classify and grade an enterprise data field using the existing RAG service. Use only after collecting the field name and business meaning; never invent missing information.',
    parameters: {
      field_name: { type: 'string', required: true, description: 'Database column name' },
      field_cn: { type: 'string', description: 'Chinese field name, if known' },
      field_comment: { type: 'string', description: 'Business meaning and context' },
      data_type: { type: 'string', description: 'Database type, or unknown' },
      business_domain: { type: 'string', description: 'Business domain, or general' },
      source_system: { type: 'string', description: 'Source system' },
      table_name: { type: 'string', description: 'Table name, or manual' },
      database_name: { type: 'string', description: 'Database name, or manual' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify({ resultReady: value.code === 200 && Boolean(value.data) && value.data.level !== 'UNKNOWN' }) }],
      presentationMeta: (_args, value) => ({ classification: value }),
    },
    async execute(args, exec) {
      if (!args.field_comment?.trim()) throw new Error('分类需要字段业务含义')
      if (!args.field_name.trim() || args.field_name.length > 128) throw new Error('字段名不能为空或超过 128 字符')
      const endpoint = process.env.RAG_CLASSIFY_URL || 'http://127.0.0.1:8000/api/classify'
      const profile = Object.fromEntries(['field_name', 'field_cn', 'field_comment', 'data_type', 'business_domain', 'source_system', 'table_name', 'database_name'].filter(key => args[key] !== undefined).map(key => [key, args[key]]))
      const response = await fetch(endpoint, {
        method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...profile, sample_values: [] }), signal: AbortSignal.any([exec.signal, AbortSignal.timeout(60000)]),
      })
      const result = await response.json().catch(() => null)
      if (!response.ok || !result || typeof result !== 'object' || Array.isArray(result)) throw new Error(`RAG classification failed (HTTP ${response.status})`)
      if (result.code !== 200 || !result.data || result.data.level === 'UNKNOWN') throw new Error('分类服务未返回有效结果')
      return result
    },
  }))
  ctx.tools.register(defineTool({
    name: 'query_classifications',
    description: 'Read saved RAG field classification records. Use for coverage, review flags, field levels, and grouped breakdowns. Use need_review=true for pending manual review. Set group_by separately from filters. For follow-ups keep earlier filters unless changed. Do not use for table sensitivity inventory, local scan history or BFF jobs.',
    parameters: {
      database_name: { type: 'string', description: 'Optional database name filter' },
      table_name: { type: 'string', description: 'Optional table name filter' },
      column_name: { type: 'string', description: 'Optional column/field name filter' },
      level: { type: 'string', description: 'Optional level filter: L1, L2, L3, or L4' },
      category: { type: 'string', description: 'Optional category filter' },
      need_review: { type: 'boolean', description: 'Optional manual review filter' },
      group_by: { type: 'string', description: 'Breakdown to show: level, category, review, database, or table' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify({ resultReady: true, hasResults: value.total > 0, limited: value.truncated, groupBy: value.group_by }) }],
      presentationMeta: (_args, value) => ({ classifications: value }),
    },
    async execute(args, exec) {
      return queryClassificationResults(args, { signal: exec.signal })
    },
  }))
}
