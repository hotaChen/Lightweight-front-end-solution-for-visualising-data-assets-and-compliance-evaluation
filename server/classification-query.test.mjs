import { test } from 'node:test'
import assert from 'node:assert/strict'
import { queryClassificationResults } from './harness-classify-tool.mjs'

test('classification result query respects API page limit and aggregates every page', async () => {
  const calls = []
  const fetchImpl = async url => {
    const parsed = new URL(url)
    const limit = Number(parsed.searchParams.get('limit'))
    const offset = Number(parsed.searchParams.get('offset'))
    calls.push({ limit, offset })
    assert.ok(limit <= 200)
    const rows = offset === 0
      ? Array.from({ length: 200 }, (_, index) => ({ result_id: index + 1, level: index % 2 ? 'L2' : 'L3', category: '个人信息', need_review: index % 2 === 0, table_name: 'customer' }))
      : [{ result_id: 201, level: 'L4', category: '业务数据', need_review: false, table_name: 'employee' }]
    return { ok: true, json: async () => rows }
  }

  const result = await queryClassificationResults({}, { fetchImpl, endpoint: 'http://rag.test/api/results' })
  assert.deepEqual(calls, [{ limit: 200, offset: 0 }, { limit: 200, offset: 200 }])
  assert.equal(result.total, 201)
  assert.equal(result.returned, 100)
  assert.equal(result.by_level.L3, 100)
  assert.equal(result.by_level.L2, 100)
  assert.equal(result.by_level.L4, 1)
  assert.equal(result.by_review.true, 100)
  assert.equal(result.by_review.false, 101)
})
