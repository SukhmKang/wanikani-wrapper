import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'

const assignment = {
  assignment_id: 10, subject_id: 50, available_at: '2026-10-01T10:00:00Z',
  srs_stage: 3, study_material: { meaning_note: 'private note' },
}
const saved = () => Response.json({ status: 'saved' })
const queue = () => import(`./reviewSync.js?test=${crypto.randomUUID()}`)

function browser(t, handler) {
  const data = new Map()
  const requests = []
  const props = {
    window: new EventTarget(),
    navigator: { onLine: true },
    localStorage: {
      get length() { return data.size },
      key: i => [...data.keys()][i],
      getItem: key => data.get(key) ?? null,
      setItem: (key, value) => data.set(key, value),
      removeItem: key => data.delete(key),
    },
    fetch: async (url, options) => {
      assert.equal(url, '/api/progress')
      requests.push(JSON.parse(options.body))
      return handler()
    },
  }
  for (const [key, value] of Object.entries(props)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old)
      else delete globalThis[key]
    })
  }
  return { requests, stored: () => [...data].filter(([key]) => key.startsWith('wk-progress-v1:')) }
}

test('save first, deduplicate rapid submissions, and exclude sensitive item data', async t => {
  const { requests, stored } = browser(t, saved)
  const sync = await queue()
  const stop = sync.startSync()
  sync.submitReview(assignment, 1, 2)
  sync.submitReview(assignment, 0, 0)
  assert.equal(stored().length, 1)
  assert.doesNotMatch(stored()[0][1], /private note/)
  assert.deepEqual([...sync.pendingReviewIds()], [10])
  await tick()
  assert.equal(requests.length, 1)
  assert.equal(requests[0].incorrect_meaning_answers, 1)
  assert.equal(requests[0].incorrect_reading_answers, 2)
  assert.equal(requests[0].retry, false)
  assert.equal(stored().length, 0)
  stop()
})

test('reloaded app checks the old slot after a lost response and preserves time', async t => {
  let connected = false
  const { requests, stored } = browser(t, () => {
    if (!connected) throw new TypeError('Connection lost after POST')
    return Response.json({ status: 'advanced' })
  })
  const sync = await queue()
  const stop = sync.startSync()
  sync.submitReview(assignment, 0, 1)
  await tick()
  stop()
  assert.equal(stored().length, 1)
  connected = true
  const restored = await queue()
  assert.deepEqual([...restored.pendingReviewIds()], [10])
  const stopRestored = restored.startSync()
  restored.retrySync()
  await tick()
  assert.equal(requests.length, 2)
  assert.deepEqual(requests[1], { ...requests[0], retry: true })
  assert.equal(stored().length, 0)
  stopRestored()
})

test('queue offline lessons, then sync exactly once on reconnect', async t => {
  const { requests, stored } = browser(t, saved)
  navigator.onLine = false
  const sync = await queue()
  const stop = sync.startSync()
  sync.submitLesson({ ...assignment, available_at: null, srs_stage: 0 })
  assert.equal(requests.length, 0)
  assert.equal(sync.pendingReviewIds().size, 0)
  assert.equal(sync.pendingReviewIds('lessons').size, 1)
  navigator.onLine = true
  window.dispatchEvent(new Event('online'))
  await tick()
  assert.equal(requests.length, 1)
  assert.equal(requests[0].mode, 'lessons')
  assert.equal(stored().length, 0)
  stop()
})

test('a rejected or malformed result stays pending without replaying automatically', async t => {
  const { requests, stored } = browser(t, () => Response.json({ detail: 'wrong slot' }, { status: 409 }))
  const sync = await queue()
  const stop = sync.startSync()
  sync.submitReview(assignment, 0, 0)
  await tick()
  window.dispatchEvent(new Event('online'))
  await tick()
  assert.equal(requests.length, 1)
  assert.equal(JSON.parse(stored()[0][1]).error, 'wrong slot')
  sync.discardResult(stored()[0][0])
  assert.equal(stored().length, 0)
  stop()
})

test('blocked local storage does not prevent immediate submission', async t => {
  const { requests } = browser(t, saved)
  localStorage.setItem = () => { throw new Error('storage disabled') }
  const sync = await queue()
  const stop = sync.startSync()
  sync.submitReview(assignment, 0, 0)
  await tick()
  assert.equal(requests.length, 1)
  assert.equal(sync.pendingReviewIds().size, 0)
  stop()
})

test('a second tab rechecks persistent state under the lock before sending', async t => {
  const { requests, stored } = browser(t, saved)
  let enter
  navigator.locks = { request: (key, action) => new Promise(resolve => { enter = () => resolve(action()) }) }
  const sync = await queue()
  const stop = sync.startSync()
  sync.submitReview(assignment, 0, 0)
  localStorage.removeItem(stored()[0][0]) // Another tab finished the same item.
  enter()
  await tick()
  assert.equal(requests.length, 0)
  assert.equal(sync.pendingReviewIds().size, 0)
  stop()
})

test('a 401 pauses writes until the app is unlocked again', async t => {
  let unlocked = false
  const { requests, stored } = browser(t, () => unlocked ? saved() : Response.json({}, { status: 401 }))
  const sync = await queue()
  const stop = sync.startSync()
  sync.submitReview(assignment, 1, 2)
  await tick()
  stop()
  assert.equal(stored().length, 1)
  unlocked = true
  const cleanup = sync.startSync()
  await tick()
  assert.equal(stored().length, 0)
  assert.deepEqual(requests[1], { ...requests[0], retry: true })
  cleanup()
})

test('a 200 response with invalid JSON is never treated as a successful sync', async t => {
  const { stored } = browser(t, () => new Response('<html>unexpected redirect</html>'))
  const sync = await queue()
  const stop = sync.startSync()
  sync.submitReview(assignment, 0, 0)
  await tick()
  assert.equal(stored().length, 1)
  assert.ok(JSON.parse(stored()[0][1]).error)
  stop()
})

test('legacy production queue and lock names survive the move to a same-origin API', async t => {
  const { requests, stored } = browser(t, saved)
  const old = Object.getOwnPropertyDescriptor(globalThis, 'location')
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { origin: 'https://wanikani-wrapper.vercel.app' } })
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'location', old)
    else delete globalThis.location
  })
  const key = 'wk-progress-v1:https://wk-api.sknitterinstance.com:reviews:10'
  const body = { mode: 'reviews', assignment_id: 10, subject_id: 50, available_at: assignment.available_at, srs_stage: 3 }
  localStorage.setItem(key, JSON.stringify({ key, body, attempts: 1, next: 0 }))
  const lock = t.mock.fn((name, send) => send())
  navigator.locks = { request: lock }
  const sync = await queue()
  assert.deepEqual([...sync.pendingReviewIds()], [10])
  assert.equal(requests.length, 0)
  const stop = sync.startSync()
  sync.submitReview(assignment, 1, 1)
  await tick()
  assert.equal(lock.mock.calls[0].arguments[0], key)
  assert.deepEqual(requests, [{ ...body, retry: true }])
  assert.equal(stored().length, 0)
  stop()
})
