import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { backendJobsChart, workspaceModule } from './workspace.mjs'

test('workspace aggregates snapshot and BFF responses over HTTP', async () => {
  const snapshot = JSON.parse(await readFile(new URL('../mock/platform.json', import.meta.url), 'utf8'))
  const server = createServer((request, response) => {
    if (request.url === '/api/platform') return response.end(JSON.stringify(snapshot))
    if (request.url === '/api/jobs?limit=50' && request.headers['x-demo-role'] === 'submitter') {
      return response.end(JSON.stringify({ items: [{ status: 'completed' }, { status: 'running' }, { status: 'completed' }] }))
    }
    response.writeHead(404).end()
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  process.env.PLATFORM_SNAPSHOT_URL = base + '/api/platform'
  process.env.AGENT_BFF_BASE_URL = base
  try {
    for (const name of ['overview', 'risk', 'catalog']) {
      const chart = await workspaceModule(name)
      assert.deepEqual(JSON.parse(JSON.stringify(chart)), chart)
      assert.equal(chart.rows.reduce((total, row) => total + row.value, 0), snapshot.tables.length)
    }
    assert.deepEqual(await workspaceModule('evaluation'), { module: 'evaluation', href: '/evaluation' })
    assert.equal((await workspaceModule('lineage')).rows[0].value, snapshot.tables.length)
    assert.deepEqual((await backendJobsChart()).rows, [{ label: 'completed', value: 2 }, { label: 'running', value: 1 }])
    await assert.rejects(workspaceModule('constructor'), /未知/)
    delete process.env.AGENT_BFF_BASE_URL
    await assert.rejects(backendJobsChart(), { status: 503 })
  } finally {
    delete process.env.PLATFORM_SNAPSHOT_URL
    delete process.env.AGENT_BFF_BASE_URL
    await new Promise(resolve => server.close(resolve))
  }
})
