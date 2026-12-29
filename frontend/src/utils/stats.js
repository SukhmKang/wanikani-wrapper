export const thresholds = { 1: 'Started', 5: 'Guru+', 7: 'Master+', 9: 'Burned' }
export const number = n => n.toLocaleString('en-US')
export const percent = ratio => {
  // A single unlearned character must never round up to complete.
  if (ratio === 1 || ratio === 0) return ratio * 100 + '%'
  if (ratio >= 0.9995) return '>99.9%'
  return (ratio * 100).toFixed(1) + '%'
}

const variants = { 剝: '剥', 頰: '頬', 塡: '填', '𠮟': '叱' }

export function indexKanji(kanji) {
  const index = new Map(kanji.map(item => [item.character, item]))
  for (const [formal, common] of Object.entries(variants)) {
    const item = index.get(common) || index.get(formal)
    if (item) {
      if (!index.has(common)) index.set(common, item)
      if (!index.has(formal)) index.set(formal, item)
    }
  }
  return index
}

export function measure(counts, index, threshold) {
  let hits = 0, total = 0, known = 0, outside = 0
  const rows = Object.entries(counts).map(([character, count]) => {
    const item = index.get(character)
    total += count
    if (!item) outside += count
    if (item?.stage >= threshold) {
      hits += count
      known++
    }
    return { ...item, character, count }
  })
  return { rows, total, hits, known, outside, ratio: total ? hits / total : 0 }
}

// Weighted by appearances. Each point represents the complete WK curriculum
// through that level, independent of the user's current SRS threshold.
export function projection(group) {
  const byLevel = Array(61).fill(0)
  for (const item of group.rows) {
    if (item.level) byLevel[item.level] += item.count
  }
  let running = 0
  return byLevel.map(count => (running += count) / (group.total || 1))
}

export function nextGoal(group, threshold) {
  const target = [50, 60, 70, 75, 80, 85, 90, 95, 98, 99, 100]
    .find(n => n * group.total > group.hits * 100 && n * group.total <= (group.total - group.outside) * 100)
  const missing = group.rows.filter(item => item.id && !(item.stage >= threshold))
    .sort((a, b) => b.count - a.count || a.level - b.level)
  let remaining = 0, hits = group.hits
  if (target) {
    for (const item of missing) {
      hits += item.count
      remaining++
      if (hits * 100 >= target * group.total) break
    }
  }
  return { missing, target, remaining }
}

export function buildStats({ kanji, sources }, threshold) {
  const index = indexKanji(kanji)
  const reference = (title, characters) => ({
    title, ...measure(Object.fromEntries([...characters].map(c => [c, 1])), index, threshold),
  })
  const library = sources.library.map(source => ({
    ...source, ...measure(source.counts, index, threshold),
  }))
  const books = library.filter(g => g.kind === 'book')
  const combined = {}
  for (const book of books) {
    for (const [c, count] of Object.entries(book.counts)) combined[c] = (combined[c] || 0) + count
  }
  const frequency = [...sources.frequency]
  const bands = [100, 250, 500, 1000, 1500, 2000, frequency.length].filter(n => n <= frequency.length)
  return {
    index, library, books,
    novels: { title: 'All novels', ...measure(combined, index, threshold) },
    jlpt: ['N5', 'N4', 'N3', 'N2', 'N1'].map(key => reference(key, sources.jlpt[key])),
    joyo: Object.entries(sources.joyo).map(([grade, chars]) =>
      reference(grade === 'secondary' ? 'Secondary' : 'Grade ' + grade, chars)),
    frequency: [...new Set(bands)].map(n => reference('Top ' + number(n), frequency.slice(0, n))),
  }
}
