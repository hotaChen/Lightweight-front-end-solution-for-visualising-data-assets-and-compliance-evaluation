import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { runAgentChat, validateMessages, classificationFromEvents } from './agent.mjs'

test('invalid requests fail before starting a runtime', () => {
  for (const payload of [null, {}, { messages: [] }, { messages: [{ role: 'system', content: 'x' }] }, { messages: [{ role: 'user', content: ' ' }] }]) {
    assert.throws(() => validateMessages(payload), { status: 400 })
  }
  assert.equal(classificationFromEvents([]), null)
})

function sendStream(response, block, stopReason) {
  const events = [
    { type: 'message_start', message: { id: 'msg-test', type: 'message', role: 'assistant', content: [], usage: { input_tokens: 10, output_tokens: 0 } } },
    { type: 'content_block_start', index: 0, content_block: block },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: stopReason }, usage: { output_tokens: 10 } },
    { type: 'message_stop' },
  ]
  response.writeHead(200, { 'Content-Type': 'text/event-stream' })
  response.end(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
}

test('real official SDK subprocess calls the RAG plugin and returns trusted metadata', { timeout: 120000 }, async () => {
  const result = { field_name: 'mobile', category: '个人信息', subcategory: '联系方式', level: 'L3', confidence: 0.9, reason: '测试依据', evidence: [], need_review: true, decision_path: 'rag_llm' }
  const requests = []
  let handlerFailure
  let ragCalls = 0
  const service = createServer(async (request, response) => {
    let text = ''
    for await (const chunk of request) text += chunk
    const body = JSON.parse(text || '{}')
    if (request.url === '/classify') {
      ragCalls += 1
      assert.equal(body.field_name, 'mobile')
      assert.deepEqual(body.sample_values, [])
      response.setHeader('Content-Type', 'application/json')
      response.end(JSON.stringify({ code: 200, message: 'ok', data: result }))
      return
    }
    if (request.url?.endsWith('/messages')) {
      requests.push(body)
      try { assert.deepEqual(body.tools.map(tool => tool.name).sort(), ['chart_backend_jobs', 'classify_field', 'open_workspace_module', 'query_classifications', 'read_scan_runs']) } catch (error) {
        handlerFailure = error
        sendStream(response, { type: 'text', text: '测试工具列表不匹配' }, 'end_turn')
        return
      }
      const toolResult = body.messages.some(message => message.content.some(block => block.type === 'tool_result'))
      sendStream(response, toolResult
        ? { type: 'text', text: '已完成 mobile 分类，请人工复核。' }
        : { type: 'tool_use', id: 'tool-1', name: 'classify_field', input: { field_name: 'mobile', field_comment: '客户联系方式' } }, toolResult ? 'end_turn' : 'tool_use')
      return
    }
    response.writeHead(404).end()
  })
  await new Promise(resolve => service.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${service.address().port}`
  const previous = { DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY, DEEPSEEK_BASE_URL: process.env.DEEPSEEK_BASE_URL, DEEPSEEK_MODEL: process.env.DEEPSEEK_MODEL, RAG_CLASSIFY_URL: process.env.RAG_CLASSIFY_URL }
  Object.assign(process.env, { DEEPSEEK_API_KEY: 'sk-local-test-only', DEEPSEEK_BASE_URL: url, DEEPSEEK_MODEL: 'deepseek-flash', RAG_CLASSIFY_URL: `${url}/classify` })
  try {
    const reply = await runAgentChat({ messages: [{ role: 'user', content: 'mobile 是客户联系方式，请分类。' }] })
    if (handlerFailure) throw handlerFailure
    assert.equal(reply.engine, 'deepseek-harness-sdk')
    assert.deepEqual(reply.tools, [{ name: 'classify_field', ok: true }])
    const toolResult = requests.at(-1).messages.flatMap(message => message.content).find(block => block.type === 'tool_result')
    assert.doesNotMatch(JSON.stringify(toolResult), /mobile|测试依据/)
    assert.equal(reply.message, '已完成 mobile 分类，请人工复核。')
    assert.deepEqual(reply.result, result)
    assert.equal(ragCalls, 1)
    assert.equal(requests.length, 2)
  } catch (error) {
    console.error(error)
    throw error
  } finally {
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value }
    service.closeAllConnections()
    await new Promise(resolve => service.close(resolve))
  }
})
