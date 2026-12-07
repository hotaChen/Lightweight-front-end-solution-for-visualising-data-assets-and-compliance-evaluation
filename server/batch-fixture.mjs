import assert from 'node:assert/strict'
import { createServer } from 'node:http'

// Browser acceptance server with no production or external model connections.
const run = {
  run_id: 'synthetic-run', source_database: 'synthetic_demo', source_system: 'fixture',
  status: 'SUCCESS', total_fields: 2, success_fields: 2, review_fields: 1, failed_fields: 0,
  model_name: 'local fixture', knowledge_base_version: 'fixture',
  started_at: '2026-12-07T09:00:00Z', finished_at: '2026-12-07T09:00:01Z',
}
let posts = 0
const server = createServer(async (request, response) => {
  const respond = (body, status = 200) => {
    response.writeHead(status, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify(body))
  }
  if (request.url === '/api/health') return respond({ status: 'ok' })
  if (request.url === '/api/source/tables') {
    return respond([{ database_name: 'synthetic_demo', table_name: 'synthetic_alpha', table_comment: '合成验收表', column_count: 2 }])
  }
  if (request.method === 'POST' && request.url === '/api/pipeline/run') {
    let json = ''
    for await (const chunk of request) json += chunk
    try {
      assert.deepEqual(JSON.parse(json), { table_names: ['synthetic_alpha'], sample_limit: 0, continue_on_error: true })
      posts++
      console.log('Confirmed POST count: ' + posts)
      return respond(run)
    } catch {
      return respond({ detail: 'fixture received an unexpected scope' },400)
    }
  }
  if (request.url === '/api/runs/synthetic-run') return respond(run)
  if (request.url?.startsWith('/api/results?')) return respond([])
  return respond({ detail: 'fixture route not found' }, 404)
})
server.listen(19879, '127.0.0.1', () => console.log('Synthetic RAG fixture: 19879'))
