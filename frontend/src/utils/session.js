// An assignment carries its mistakes and current prompt with it when requeued.
// Only a confirmed transition changes the counters, so Undo has no side effects.
export const LESSON_BATCH = 5

export function beginRound(rows, mode) {
  return {
    items: rows.map(row => ({ ...row, phase: 'meaning', meaning: 0, reading: 0 })),
    learning: mode === 'lessons' && rows.length ? 0 : null,
    batch: mode === 'lessons' ? Math.min(LESSON_BATCH, rows.length) : null,
  }
}

export function learnNext(round) {
  const next = round.learning + 1
  return { ...round, learning: next < round.batch ? next : null }
}

export function needsReading(item) {
  return item.subject_type !== 'radical' && item.subject_type !== 'kana_vocabulary'
}

export function advance(round, correct, subject, random = Math.random) {
  const [current, ...items] = round.items
  if (!correct) {
    const last = round.batch === null ? items.length : round.batch - 1
    const position = last ? 1 + Math.floor(random() * last) : 0
    items.splice(position, 0, { ...current, [current.phase]: current[current.phase] + 1 })
    return { ...round, items }
  }
  if (current.phase === 'meaning' && needsReading(subject)) {
    items.unshift({ ...current, phase: 'reading' })
    return { ...round, items }
  }
  if (round.batch === 1) {
    return { items, batch: Math.min(LESSON_BATCH, items.length), learning: items.length ? 0 : null }
  }
  return { ...round, items, batch: round.batch === null ? null : round.batch - 1 }
}
