import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apiFetch, getAuthScope, onAuthRequired } from './api.js'
import { getSession, revokeSession, signOut } from './auth.js'

const challenge = { authenticated: false, nonce: 'nonce', client_id: 'client' }
const session = { authenticated: true, email: 'owner@example.com', expires_at: Math.floor(Date.now() / 1000) + 120 }

function browser(t) {
  const db = new Map()
  const window = new EventTarget()
  const localStorage = {
    getItem: key => db.get(key) ?? null,
    setItem: (key, value) => db.set(key, value),
    removeItem: key => db.delete(key),
  }
  for (const [key, value] of Object.entries({ window, localStorage })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old)
      else delete globalThis[key]
    })
  }
  return db
}

test('migration purges the legacy password and leaves progress intact', async t => {
  const storage = browser(t)
  storage.set('wk-app-password', 'secret')
  storage.set('wk-progress-v1::reviews:1', 'pending')
  await import('./api.js?migration')
  assert.deepEqual([...storage.keys()], ['wk-progress-v1::reviews:1'])
})

test('Google challenge and sign-in stay on the app origin, no credentials in storage', async t => {
  const storage = browser(t)
  const fetch = t.mock.method(globalThis, 'fetch', async path =>
    Response.json(path.endsWith('/session') ? challenge : session))
  assert.deepEqual(await getSession(), challenge)
  assert.deepEqual(await getSession('signed-google-id-token'), session)
  assert.equal(storage.size, 0)
  const calls = fetch.mock.calls
  assert.deepEqual(calls.map(c => c.arguments[0]), ['/api/auth/session', '/api/auth/google'])
  for (const { arguments: [, init] } of calls) {
    assert.equal(init.credentials, 'same-origin')
    assert.equal(init.mode, 'same-origin')
    assert.equal(init.redirect, 'error')
    assert.equal(init.cache, 'no-store')
    assert.equal(init.headers.get('X-WK-Request'), '1')
    assert.equal(init.headers.has('X-App-Password'), false)
  }
  assert.equal(calls[1].arguments[1].method, 'POST')
  assert.deepEqual(JSON.parse(calls[1].arguments[1].body), { credential: 'signed-google-id-token' })
})

test('malformed, expired, or unauthorized Google responses cannot establish a session', async t => {
  const storage = browser(t)
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}))
  await assert.rejects(getSession(), /verify/)
  fetch.mock.mockImplementation(async () => Response.json({ ...session, expires_at: 1 }))
  await assert.rejects(getSession(), /verify/)
  fetch.mock.mockImplementation(async () => Response.json(challenge))
  await assert.rejects(getSession('bad'), /verify/)
  fetch.mock.mockImplementation(async () => Response.json({}, { status: 403 }))
  await assert.rejects(getSession('wrong-account'), /access/)
  assert.equal(storage.size, 0)
})

test('device revocation and successful logout issue separate writes, only logout clears this device', async t => {
  const storage = browser(t)
  const lock = t.mock.fn()
  const cleanup = onAuthRequired(lock)
  const scope = getAuthScope()
  storage.set('wk-dashboard-v1', 'cached')
  storage.set('wk-progress-v1::reviews:1', 'pending')
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true }))
  await revokeSession('remote-id')
  assert.equal(lock.mock.callCount(), 0)
  assert.equal(getAuthScope(), scope)
  await signOut()
  assert.equal(lock.mock.callCount(), 1)
  assert.deepEqual([...storage.keys()], ['wk-progress-v1::reviews:1'])
  assert.deepEqual(fetch.mock.calls.map(c => c.arguments[0]), ['/api/auth/revoke', '/api/auth/logout'])
  assert.deepEqual(JSON.parse(fetch.mock.calls[0].arguments[1].body), { id: 'remote-id' })
  cleanup()
})

test('401 and another tab signing out both lock the active session', async t => {
  browser(t)
  const lock = t.mock.fn()
  const cleanup = onAuthRequired(lock)
  const scope = getAuthScope()
  t.mock.method(globalThis, 'fetch', async () => Response.json({}, { status: 401 }))
  await apiFetch('/api/summary')
  assert.equal(lock.mock.callCount(), 1)
  assert.notEqual(getAuthScope(), scope)
  window.dispatchEvent(Object.assign(new Event('storage'), { key: 'wk-login-id', newValue: null }))
  assert.equal(lock.mock.callCount(), 2)
  cleanup()
})

test('mutations are never replayed on a connection failure', async t => {
  browser(t)
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('network') })
  await assert.rejects(apiFetch('/api/progress', { method: 'POST' }), TypeError)
  assert.equal(fetch.mock.callCount(), 1)
  await assert.rejects(apiFetch('https://other.example/api/progress'), /Invalid API path/)
  assert.equal(fetch.mock.callCount(), 1)
})

test('denied session refresh locks once, without a retry loop on the login screen', async t => {
  browser(t)
  const lock = t.mock.fn()
  const cleanup = onAuthRequired(lock)
  getAuthScope()
  t.mock.method(globalThis, 'fetch', async () => Response.json({}, { status: 401 }))
  await assert.rejects(getSession(), /sign in again/)
  await assert.rejects(getSession(), /sign in again/)
  assert.equal(lock.mock.callCount(), 1)
  cleanup()
})

test('an unconfirmed sign-out is surfaced for retry', async t => {
  browser(t)
  const lock = t.mock.fn()
  const cleanup = onAuthRequired(lock)
  const scope = getAuthScope()
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: false }))
  await assert.rejects(signOut(), /sign-out/)
  assert.equal(getAuthScope(), scope)
  assert.equal(lock.mock.callCount(), 0)
  cleanup()
})
