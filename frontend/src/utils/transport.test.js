import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createTransport } from './transport.js'

const frontend = 'https://wanikani-wrapper.vercel.app'
const base = 'https://wk-api.sknitterinstance.com'
const path = '/api/summary?defer_lessons=true'
const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: true } })
after(() => {
  if (original) Object.defineProperty(globalThis, 'navigator', original)
  else delete globalThis.navigator
})

test('a failed direct read uses the same backend without changing the queue namespace', async t => {
  const config = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url)))
  assert.deepEqual(config.rewrites[0], { source: '/api/:path*', destination: base + '/api/:path*' })
  const request = createTransport(base, frontend)
  const mock = t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.startsWith('https:')) throw new TypeError('DNS unavailable')
    assert.equal(init.headers.get('X-App-Password'), 'test')
    assert.equal(init.credentials, 'omit')
    return Response.json({ ok: true })
  })
  const init = { headers: new Headers({ 'X-App-Password': 'test' }) }
  assert.equal((await request(path, init)).status, 200)
  await request('/api/progress', { ...init, method: 'POST' })
  assert.deepEqual(mock.mock.calls.map(c => c.arguments[0]), [base + path, path, '/api/progress'])
  t.mock.method(Date, 'now', () => 4e12)
  await request(path, init)
  assert.equal(mock.mock.calls[3].arguments[0], base + path)
})

test('a network failure never replays a mutation', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('network') })
  const request = createTransport(base, frontend)
  await assert.rejects(request('/api/progress', { method: 'POST' }), TypeError)
  assert.equal(mock.mock.callCount(), 1)
})

test('passcode errors, aborts, and other deployments never trigger a second request', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({}, {status: 401}))
  const request = createTransport(base, frontend)
  assert.equal((await request(path, {})).status, 401)
  mock.mock.mockImplementation(async () => { throw new TypeError('network') })
  await assert.rejects(request(path, { signal: AbortSignal.abort() }))
  await assert.rejects(createTransport(base, 'http://localhost:3000')(path, {}))
  await assert.rejects(createTransport('https://another.example', frontend)(path, {}))
  assert.equal(mock.mock.callCount(), 4)
})
