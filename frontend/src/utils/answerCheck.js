import * as wanakana from 'wanakana'

/**
 * Normalize a string for comparison: lowercase, trim whitespace, collapse internal spaces.
 */
function normalizeMeaning(str) {
  return str.toLowerCase().trim().replace(/\s+/g, ' ')
}

// Only a single insertion, deletion or substitution is allowed. Bound work to
// the length of the answer and avoid allocating a matrix on each keystroke.
function isClose(input, target) {
  if (Math.min(input.length, target.length) <= 3) return input === target
  if (Math.abs(input.length - target.length) > 1) return false
  let changed = false
  let i = 0, j = 0
  while (i < input.length && j < target.length) {
    if (input[i] === target[j]) { i++; j++; continue }
    if (changed) return false
    changed = true
    if (input.length >= target.length) i++
    if (input.length <= target.length) j++
  }
  return !changed || (i === input.length && j === target.length)
}
/**
 * Check a meaning answer against the item.
 * Returns { correct: boolean, blacklisted: boolean }
 */
export function checkMeaning(input, item) {
  const normalized = normalizeMeaning(input)
  if (!normalized) return { correct: false, blacklisted: false }

  // Check blacklist first
  const isBlacklisted = (item.auxiliary_meanings || []).some(
    am => am.type === 'blacklist' && normalizeMeaning(am.meaning) === normalized
  )
  if (isBlacklisted) {
    return { correct: false, blacklisted: true }
  }

  if (item.auxiliary_meanings?.some(am =>
    am.type === 'whitelist' && normalizeMeaning(am.meaning) === normalized
  )) return { correct: true, blacklisted: false }

  // Check accepted meanings
  const acceptedMeanings = (item.meanings || []).filter(m => m.accepted_answer)
  const matchesMeaning = acceptedMeanings.some(
    m => normalizeMeaning(m.meaning) === normalized || isClose(normalized, normalizeMeaning(m.meaning))
  )
  if (matchesMeaning) return { correct: true, blacklisted: false }

  // Check user synonyms
  const synonyms = item.study_material?.meaning_synonyms || []
  const matchesSynonym = synonyms.some(
    s => normalizeMeaning(s) === normalized || isClose(normalized, normalizeMeaning(s))
  )
  if (matchesSynonym) return { correct: true, blacklisted: false }

  return { correct: false, blacklisted: false }
}

// Run only on completed readings, so the IME can still compose na, nya, etc.
// Commit syllabic n before removing spaces: "shin you" is しんよう, not しにょう.
export function normalizeReading(input) {
  const compact = input.toLowerCase().replace(/[nｎ]{1,2}(?=\s|$)/g, 'ん').replace(/\s+/g, '')
  return wanakana.toHiragana(compact)
}

export function checkReading(input, item) {
  const inputHiragana = normalizeReading(input)
  if (!inputHiragana) return { correct: false }

  const allReadings = item.readings || []
  const acceptedReadings = allReadings.filter(r => r.accepted_answer)

  const matches = acceptedReadings.some(r => normalizeReading(r.reading) === inputHiragana)
  if (matches) return { correct: true }

  // Check if input matches a valid but non-accepted reading (wrong reading type)
  const wrongType = allReadings.find(
    r => !r.accepted_answer && normalizeReading(r.reading) === inputHiragana
  )
  if (wrongType) {
    const expectedTypes = [...new Set(acceptedReadings.map(r => r.type).filter(Boolean))]
    return { correct: false, wrongReadingType: wrongType.type, expectedTypes }
  }

  return { correct: false }
}
