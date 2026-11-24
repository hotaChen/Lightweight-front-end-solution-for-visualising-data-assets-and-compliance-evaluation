import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'cxcy-classification-tools'
export const inject = ['tools']

export async function queryClassificationResults(args, { fetchImpl = fetch, signal, endpoint = process.env.RAG_RESULTS_URL || 'http://127.0.0.1:8000/api/results' } = {}) {
  const pageSize = 200
  const maxRows = 5000
  const filters = Object.fromEntries(['database_name', 'table_name', 'column_name', 'level', 'category', 'need_review'].filter(key => args[key] !== undefined && args[key] !== '').map(key => [key, String(args[key])]))
  const allRows = []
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
  return { rows: allRows.slice(0, 100), total: allRows.length, returned: Math.min(allRows.length, 100), truncated: allRows.length >= maxRows, by_level: countBy('level'), by_category: countBy('category'), by_review: countBy('need_review'), by_table: countBy('table_name'), filters }
}

export function apply(ctx) {
  ctx.tools.guard(exec => ['classify_field', 'query_classifications'].includes(exec.name) ? undefined : 'Only classification tools are enabled in this application')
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
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      presentationMeta: (_args, value) => ({ classification: value }),
    },
    async execute(args, exec) {
      if (!args.field_name.trim() || args.field_name.length > 128) throw new Error('字段名不能为空或超过 128 字符')
      const endpoint = process.env.RAG_CLASSIFY_URL || 'http://127.0.0.1:8000/api/classify'
      const profile = Object.fromEntries(['field_name', 'field_cn', 'field_comment', 'data_type', 'business_domain', 'source_system', 'table_name', 'database_name'].filter(key => args[key] !== undefined).map(key => [key, args[key]]))
      const response = await fetch(endpoint, {
        method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...profile, sample_values: [] }), signal: AbortSignal.any([exec.signal, AbortSignal.timeout(60000)]),
      })
      const result = await response.json().catch(() => null)
      if (!response.ok || !result || typeof result !== 'object' || Array.isArray(result)) throw new Error(`RAG classification failed (HTTP ${response.status})`)
      return result
    },
  }))
  ctx.tools.register(defineTool({
    name: 'query_classifications',
    description: 'Read previously persisted database field classification results. Use this for questions about classification coverage, levels, review status, categories, tables, or specific fields. Results only cover fields already classified and persisted; they do not imply unclassified database fields are safe.',
    parameters: {
      database_name: { type: 'string', description: 'Optional database name filter' },
      table_name: { type: 'string', description: 'Optional table name filter' },
      column_name: { type: 'string', description: 'Optional column/field name filter' },
      level: { type: 'string', description: 'Optional level filter: L1, L2, L3, or L4' },
      category: { type: 'string', description: 'Optional category filter' },
      need_review: { type: 'boolean', description: 'Optional manual review filter' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      presentationMeta: (_args, value) => ({ classifications: value }),
    },
    async execute(args, exec) {
      return queryClassificationResults(args, { signal: exec.signal })
    },
  }))
}
