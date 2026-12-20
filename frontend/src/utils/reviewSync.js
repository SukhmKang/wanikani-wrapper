import { useSyncExternalStore } from 'react'
import { apiFetch } from './api.js'
import { invalidateStudyData } from './studyData.js'

// Keep the same storage keys *and* cross-tab locks as the previous client.
// These are cache namespaces only. All network traffic now stays same-origin.
const legacyBase = globalThis.location?.origin === 'https://wanikani-wrapper.vercel.app'
  ? 'https://wk-api.sknitterinstance.com' : ''
const prefix = `wk-progress-v1:${legacyBase}:`
const backoff = [3000, 10000, 30000]
const entries = new Map()
const listeners = new Set()
let snapshot = []
let enabled = false
let running = false
let wakeup

function publish() {
  snapshot = [...entries.values()]
  listeners.forEach(listener => listener())
}

function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useSyncQueue() {
  return useSyncExternalStore(subscribe, () => snapshot)
}

export function useReviewSync(mode) {
  const items = useSyncQueue().filter(row => row.body.mode === mode)
  return { pending: items.length, failed: items.filter(row => row.error).length }
}

export function pendingReviewIds(mode = 'reviews') {
  return new Set(snapshot.filter(row => row.body.mode === mode).map(row => row.body.assignment_id))
}

function read(key) {
  try {
    const row = JSON.parse(localStorage.getItem(key))
    if (row?.key === key && row.body?.assignment_id) return row
  } catch { /* unavailable storage or corrupt entry */ }
}

function save(row) {
  try {
    if (row.volatile) row = { ...row, volatile: false }
    localStorage.setItem(row.key, JSON.stringify(row))
  } catch {
    // Still attempt to submit; warn the user not to close this tab.
    row = { ...row, volatile: true }
  }
  entries.set(row.key, row)
  publish()
}

function forget(key) {
  try { localStorage.removeItem(key) } catch { /* retry reconciliation is safe */ }
  entries.delete(key)
  publish()
  invalidateStudyData()
}

function load() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key?.startsWith(prefix)) continue
      const row = read(key)
      if (row) entries.set(key, row)
    }
  } catch { /* private browsing */ }
  publish()
}

load()

function enqueue(mode, assignment, meaning = 0, reading = 0) {
  const id = assignment.assignment_id
  const key = prefix + mode + ':' + id
  if (entries.has(key) || read(key)) return
  const body = {
    mode, assignment_id: id, subject_id: assignment.subject_id, srs_stage: assignment.srs_stage,
    available_at: assignment.available_at, unlocked_at: assignment.unlocked_at,
    completed_at: new Date().toISOString(),
    incorrect_meaning_answers: meaning, incorrect_reading_answers: reading,
  }
  save({ key, body, attempts: 0, next: 0 })
  invalidateStudyData()
  pump()
}

export function submitReview(assignment, incorrectMeaning, incorrectReading) {
  enqueue('reviews', assignment, incorrectMeaning, incorrectReading)
}

export function submitLesson(assignment) {
  enqueue('lessons', assignment)
}

async function send(key) {
  // Re-read inside the cross-tab lock. Another tab may have completed this write.
  if (!enabled) return
  const current = entries.get(key)
  const row = current?.volatile ? current : read(key)
  if (!row) {
    if (current) forget(key)
    return
  }
  if (row.next === null || row.next > Date.now()) {
    entries.set(key, row)
    publish()
    return
  }
  // Persist the attempt BEFORE issuing the request. If this tab is closed,
  // the next one will check the assignment's due slot before resubmitting.
  const attempt = { ...row, attempts: row.attempts + 1, error: null }
  save(attempt)
  let error = 'Connection interrupted. Your result is waiting to sync.'
  let transient = true
  let authRequired = false
  try {
    const response = await apiFetch('/api/progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...row.body, retry: row.attempts > 0 }),
      timeoutMs: 30000,
      keepalive: true,
    })
    const result = await response.json().catch(() => null)
    if (response.ok && ['saved', 'advanced'].includes(result?.status)) {
      forget(key)
      return
    }
    transient = response.status === 429 || response.status >= 500
    if (response.status === 401) {
      authRequired = true
      error = 'Sign in to resume syncing.'
    } else if (response.status === 404) {
      error = 'Could not find the sync endpoint or assignment. Check the server version and retry.'
    } else if ([409, 422].includes(response.status) && typeof result?.detail === 'string') {
      error = result.detail
    } else {
      error = `The server could not confirm this result (HTTP ${response.status}).`
    }
  } catch { /* The write might already have reached WaniKani. */ }
  const delay = backoff[row.retries || 0]
  const next = transient && delay ? Date.now() + delay : null
  save({ ...attempt, next, error, authRequired, retries: (row.retries || 0) + 1 })
}

async function pump() {
  if (running || !enabled || navigator.onLine === false) return
  clearTimeout(wakeup)
  const row = snapshot.filter(item => item.next !== null).sort((a, b) => a.next - b.next)[0]
  if (!row) return
  const delay = row.next - Date.now()
  if (delay > 0) {
    wakeup = setTimeout(pump, delay)
    return
  }
  running = true
  try {
    // Some private browser contexts expose Web Locks but prohibit access.
    let entered = false
    try {
      if (navigator.locks?.request) {
        await navigator.locks.request(row.key, () => {
          entered = true
          return send(row.key)
        })
      }
    } catch (err) {
      if (entered) throw err
    }
    if (!entered) await send(row.key)
  } finally {
    running = false
    pump()
  }
}

export function retrySync() {
  for (const row of snapshot) {
    if (row.error) save({ ...row, next: 0, error: null, retries: 0 })
  }
  pump()
}

export function discardResult(key) {
  if (entries.get(key)?.next === null) forget(key)
}

// Mounted inside AuthGate so a locked app never triggers background requests.
export function startSync() {
  enabled = true
  function onStorage(event) {
    if (!event.key?.startsWith(prefix)) return
    const row = read(event.key)
    if (row) entries.set(event.key, row)
    else entries.delete(event.key)
    publish()
    if (!row) invalidateStudyData()
    pump()
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener('online', pump)
  load()
  for (const row of snapshot) {
    if (row.authRequired) save({ ...row, next: 0, error: null, authRequired: false })
  }
  pump()
  return () => {
    enabled = false
    clearTimeout(wakeup)
    window.removeEventListener('storage', onStorage)
    window.removeEventListener('online', pump)
  }
}
