import { test, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { apiFetch, apiJson, endSession, getAuthScope } from './api.js'
import {
  getAssignments, getGradingVersion, getLevel, getSubjects, getSummary, invalidateStudyData,
  invalidateStudyMaterial, prefetchSession, readDashboard,
} from './studyData.js'

const entries = new Map()
const disk = new Map()
const original = Object.getOwnPropertyDescriptors(globalThis)
const stub = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
stub('window', new EventTarget())
stub('navigator', { onLine: true })
stub('localStorage', {
  getItem: key => entries.get(key) ?? null,
  setItem: (key, value) => entries.set(key, value),
  removeItem: key => entries.delete(key),
})

// Minimal asynchronous IDB contract. No real browser storage or WaniKani writes.
function request(result) {
  const req = { result }
  queueMicrotask(() => req.onsuccess())
  return req
}
stub('indexedDB', {
  open: () => request({
    transaction: () => ({
      objectStore: () => ({
        get: id => request(disk.get(id)),
        put: (record, id) => disk.set(id, record),
      }),
    }),
  }),
})

const summary = { lessons: [11], reviews: [4, 5], grading_version: 'v2' }
const json = (data, status = 200) => Response.json(data, { status })
const subject = id => ({ subject_id: id, meanings: [{ meaning: 'rain' }], study_material: { meaning_note: 'old' } })
const deferred = () => {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

beforeEach(() => {
  entries.clear()
  disk.clear()
  stub('fetch', async () => { throw new Error('Unexpected network request') })
})

after(() => {
  for (const key of ['window', 'navigator', 'localStorage', 'indexedDB', 'fetch']) {
    if (original[key]) Object.defineProperty(globalThis, key, original[key])
    else delete globalThis[key]
  }
})

test('ending a session hides saved counts and invalidates in-memory data', async () => {
  globalThis.fetch = async () => json(summary)
  assert.equal((await getSummary()).reviews, 2)
  assert.equal(getGradingVersion(), 'v2')
  endSession()
  assert.equal(readDashboard(), null)
  assert.equal(getGradingVersion(), null)
})

test('refresh supersedes late dashboard results and level can fail separately', async () => {
  const old = deferred()
  globalThis.fetch = async () => old.promise
  const initial = getSummary()
  globalThis.fetch = async path => path.endsWith('level') ? json({}, 503) : json(summary)
  await Promise.all([assert.rejects(getLevel(), /503/), getSummary({ fresh: true })])
  old.resolve(json({ reviews: [], lessons: [] }))
  await initial
  assert.equal(readDashboard().reviews, 2)
  invalidateStudyData()
  assert.equal(readDashboard(), null)
  assert.equal(getGradingVersion(), 'v2')
})

test('prefetch shares ordered assignments, preserves due slots and reuses first cards', async () => {
  const calls = []
  const assignments = Array.from({ length: 10 }, (_, i) =>
    ({ subject_id: i + 1, assignment_id: i + 101, available_at: '2026-10-01T00:00:00Z' }))
  globalThis.fetch = async path => {
    calls.push(path)
    if (path.includes('assignments')) return json(assignments)
    const ids = new URL(path, 'https://example.com').searchParams.get('ids')
    return json(ids.split(',').map(id => subject(Number(id))))
  }
  const warming = prefetchSession('reviews')
  const rows = await getAssignments('reviews')
  assert.equal(rows[0].available_at, assignments[0].available_at)
  const first = rows.slice(0, 5).map(a => a.subject_id)
  const batch = await getSubjects(first)
  await warming
  assert.deepEqual(batch.map(item => item.subject_id), first)
  assert.equal(calls.length, 2)
  await getSubjects(first.slice(1, 3))
  assert.equal(calls.length, 2)
  invalidateStudyData()
  await getAssignments('reviews')
  assert.equal(calls.length, 3)
})

test('static IndexedDB subjects omit personal data and merge fresh notes', async () => {
  globalThis.fetch = async () => json([subject(1)])
  await getSubjects([1])
  assert.equal('study_material' in disk.get(1).data, false)
  invalidateStudyMaterial(1)
  const paths = []
  globalThis.fetch = async path => {
    paths.push(path)
    return json([{ subject_id: 1, study_material: { meaning_note: 'new' } }, subject(2)])
  }
  const [fresh, second] = await getSubjects([1, 2])
  assert.match(paths[0], /cached_ids=1$/)
  assert.equal(fresh.meanings[0].meaning, 'rain')
  assert.equal(fresh.study_material.meaning_note, 'new')
  assert.equal(second.subject_id, 2)
  endSession()
  globalThis.fetch = async path => { paths.push(path); return json([subject(1)]) }
  await getSubjects([1])
  assert.doesNotMatch(paths[1], /cached_ids/)
})

test('refreshes old 綺 and 綺麗 cards once while retaining unrelated cached subjects', async () => {
  const entries = [{ kanji: '綺', mnemonic: 'silk' }, { kanji: '麗', mnemonic: 'deer' }]
  const rows = ['綺', '綺麗', '麗'].map((characters, i) => ({
    ...subject(i + 1), characters, kanji_mnemonics: entries.filter(e => characters.includes(e.kanji)),
  }))
  for (const row of rows) {
    disk.set(row.subject_id, { scope: getAuthScope(), expires: Date.now() + 60000,
      data: { ...row, kanji_mnemonics: row.kanji_mnemonics.filter(e => e.kanji !== '綺') } })
  }
  globalThis.fetch = async path => {
    assert.match(path, /cached_ids=3$/)
    return json([rows[0], rows[1], { subject_id: 3 }])
  }
  const ids = [1, 2, 3]
  const cards = await getSubjects(ids)
  assert.deepEqual(cards.map(row => row.kanji_mnemonics), [[entries[0]], entries, [entries[1]]])
  ids.forEach(invalidateStudyMaterial)
  globalThis.fetch = async path => {
    assert.match(path, /cached_ids=1,2,3$/)
    return json(ids.map(subject_id => ({ subject_id })))
  }
  assert.deepEqual((await getSubjects(ids))[1].kanji_mnemonics, entries)
})

test('incomplete and failed batches are retryable', async () => {
  globalThis.fetch = async () => json([subject(1)])
  await assert.rejects(getSubjects([1, 2]), /study item/)
  globalThis.fetch = async () => json({}, 429)
  await assert.rejects(getSubjects([2]), /busy/)
  globalThis.fetch = async () => json([subject(2)])
  assert.deepEqual((await getSubjects([1, 2])).map(item => item.subject_id), [1, 2])
})

test('late 401 leaves newer login intact and hibernation is actionable', async () => {
  const old = deferred()
  globalThis.fetch = async () => old.promise
  const response = apiFetch('/api/summary?defer_lessons=true')
  endSession()
  const scope = getAuthScope()
  old.resolve(json({}, 401))
  await response
  assert.equal(getAuthScope(), scope)
  globalThis.fetch = async () => json({ detail: 'Your account is hibernating.' }, 403)
  await assert.rejects(getSummary(), /hibernating/)
  assert.equal(getAuthScope(), scope)
})

test('caller cancellation and timeout both reach fetch', async () => {
  globalThis.fetch = async (_, { signal }) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(json({})), 500)
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason) })
  })
  const controller = new AbortController()
  const result = apiJson('/api/summary?defer_lessons=true', { signal: controller.signal })
  controller.abort()
  await assert.rejects(result, { name: 'AbortError' })
  await assert.rejects(apiJson('/api/summary?defer_lessons=true', { timeoutMs: 5 }), /too long/)
})

test('deferred lesson count never disables available reviews', async () => {
  globalThis.fetch = async () => json({ ...summary, lessons: [], lessons_pending: true })
  const preview = await getSummary()
  assert.equal(preview.lessons, null)
  assert.equal(preview.reviews, 2)
})

test('filtered next batch never leaks into a new quiz, and old server rows are refused', async () => {
  globalThis.fetch = async path => json([{ assignment_id: path.includes('exclude=1') ? 2 : 1,
    subject_id: 100, available_at: '2026-12-01T00:00:00Z' }])
  assert.equal((await getAssignments('reviews', { exclude: [1] }))[0].assignment_id, 2)
  assert.equal((await getAssignments('reviews'))[0].assignment_id, 1)
  globalThis.fetch = async () => json([{ assignment_id: 3 }])
  await assert.rejects(getAssignments('reviews', { fresh: true }), /update/)
})

test('cached checks are scoped, expire with the grading version and honor manual corrections', async () => {
  const { checkAlternative, overrideAcceptance } = await import('./meaning.js')
  let requests = 0
  globalThis.fetch = async path => {
    if (path.includes('summary')) return json({ ...summary, grading_version: 'v' + requests })
    requests++
    return json({ accepted: true })
  }
  await getSummary()
  const item = { ...subject(1), characters: '雨', subject_type: 'kanji' }
  const check = () => checkAlternative('rainfall', item, new AbortController().signal)
  const result = await check()
  assert.ok(result.accepted)
  assert.ok((await check()).accepted)
  assert.equal(requests, 1)
  assert.doesNotMatch(entries.get('wk-meaning-v2'), /rainfall/)
  overrideAcceptance(result.hash)
  assert.equal((await check()).accepted, false)
  await getSummary({fresh:true})
  assert.ok((await check()).accepted)
  assert.equal(requests, 2)
})

test('refreshes stale 勧 and missing 励 in compounds without dropping valid cached rows', async () => {
  const rows = ['勧誘', '激励', '勧'].map((characters, i) => ({
    ...subject(i + 1), characters,
    kanji_mnemonics: [i === 1 ? { kanji: '励', mnemonic: 'workers emerging' }
      : { kanji: '勧', mnemonic: 'strong recommendation' }],
  }))
  rows.forEach((row, i) => disk.set(i + 1, { scope: getAuthScope(), expires: Date.now() + 60000,
    data: { ...row, kanji_mnemonics: [[{ kanji: '勧', mnemonic: 'workers emerging' }], [], row.kanji_mnemonics][i] } }))
  globalThis.fetch = async path => {
    assert.match(path, /cached_ids=3$/)
    return json([rows[0], rows[1], { subject_id: 3 }])
  }
  const cards = await getSubjects([1, 2, 3])
  assert.deepEqual(cards.map(r => r.kanji_mnemonics), rows.map(r => r.kanji_mnemonics))
})

test('refreshes scan corrections in compounds and missing stories once', async () => {
  const rows = ['道路', '賂'].map((characters, i) => ({
    ...subject(i + 1), characters, kanji_mnemonics: [{ kanji: characters.at(-1), mnemonic: 'fixed' }],
  }))
  rows.forEach((row, i) => disk.set(i + 1, { scope: getAuthScope(), expires: Date.now() + 60000,
    data: { ...row, kanji_mnemonics: i ? [] : [{ kanji: '路', mnemonic: 'bribe' }] } }))
  globalThis.fetch = async path => {
    assert.doesNotMatch(path, /cached_ids/)
    return json(rows)
  }
  const ids = [1, 2]
  assert.deepEqual((await getSubjects(ids)).map(r => r.kanji_mnemonics), rows.map(r => r.kanji_mnemonics))
  ids.forEach(invalidateStudyMaterial)
  globalThis.fetch = async path => {
    assert.match(path, /cached_ids=1,2$/)
    return json(ids.map(subject_id => ({ subject_id })))
  }
  assert.equal((await getSubjects(ids))[0].kanji_mnemonics[0].mnemonic, 'fixed')
})
