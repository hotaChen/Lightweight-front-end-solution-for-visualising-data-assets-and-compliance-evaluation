// Minimal diagnostic: no field data and no credential values are printed.
const key = process.env.DEEPSEEK_API_KEY?.trim()
if (!key) throw new Error('DEEPSEEK_API_KEY is not configured')
const base = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/$/, '')
const model = process.env.DEEPSEEK_MODEL || 'deepseek-flash'
const start = Date.now()
try {
  const response = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: '请仅回复：连接成功' }], max_tokens: 32, stream: false }),
    signal: AbortSignal.timeout(60000),
  })
  const payload = await response.json().catch(() => null)
  console.log(JSON.stringify({ status: response.status, requestedModel: model, model: payload?.model, id: payload?.id, reply: payload?.choices?.[0]?.message?.content, usage: payload?.usage, errorType: payload?.error?.type, errorCode: payload?.error?.code, elapsedMs: Date.now() - start }))
  if (!response.ok) process.exitCode = 1
} catch (error) {
  console.log(JSON.stringify({ error: error.name, cause: error.cause?.code, elapsedMs: Date.now() - start }))
  process.exitCode = 1
}
