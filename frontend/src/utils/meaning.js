import { apiJson, getAuthScope } from './api.js'
import { getGradingVersion } from './studyData.js'

// Keep the last few hundred decisions. Never put the actual answers in storage.
const KEY = 'wk-meaning-v2'
const LIMIT = 300
const DAY = 86_400_000

function decisions() {
  try {
    const rows = JSON.parse(localStorage.getItem(KEY))
    if (Array.isArray(rows)) return rows.filter(row => row?.until > Date.now() && typeof row.accepted === 'boolean')
  } catch { /* A blocked cache must never block a review. */ }
  return []
}

function remember(hash, accepted, ttl) {
  if (!hash) return
  const rows = decisions().filter(row => row.hash !== hash)
  rows.push({ hash, accepted, until: Date.now() + ttl })
  try { localStorage.setItem(KEY, JSON.stringify(rows.slice(-LIMIT))) } catch { /* optional */ }
}

async function fingerprint(body, item) {
  const version = getGradingVersion()
  if (!version || !globalThis.crypto?.subtle) return null
  const key = JSON.stringify([getAuthScope(), version, item.subject_id, body,
    item.auxiliary_meanings, item.study_material?.meaning_synonyms])
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
}

export async function checkAlternative(input, item, signal) {
  const body = {
    user_answer: input.trim().toLowerCase().replace(/\s+/g, ' '),
    accepted_meanings: item.meanings.filter(m => m.accepted_answer).map(m => m.meaning),
    characters: item.characters,
    subject_type: item.subject_type,
  }
  const hash = await fingerprint(body, item).catch(() => null)
  const hit = hash && decisions().find(row => row.hash === hash)
  if (hit) return { accepted: hit.accepted, hash }
  if (signal.aborted) return null
  const data = await apiJson('/api/check_meaning', {
    method: 'POST', signal, timeoutMs: 2400,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  if (data.manual || typeof data.accepted !== 'boolean') return null
  if (!signal.aborted) remember(hash, data.accepted, data.accepted ? 7 * DAY : 3600_000)
  return { accepted: data.accepted, hash }
}

export function overrideAcceptance(hash) {
  // An explicit correction wins over the server's cached positive decision.
  remember(hash, false, 7 * DAY)
}
