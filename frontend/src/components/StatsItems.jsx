import { useMemo, useRef, useState } from 'react'
import { number, thresholds } from '../utils/stats.js'
import { Tile, StageKey, rank as stages } from './StatsTiles.jsx'

const types = { radical: 'Radicals', kanji: 'Kanji', vocabulary: 'Vocabulary' }
const defaults = { query: '', type: '', stage: '', level: '' }

// Match half-width and full-width kana, katakana and hiragana.
function normalize(text) {
  return text.normalize('NFKC').toLowerCase().trim()
    .replace(/[ァ-ヶ]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60))
}

function catalog(data) {
  const items = [...data.kanji, ...data.items].map(item => ({
    item,
    type: item.type === 'kana_vocabulary' ? 'vocabulary' : item.type,
    stage: item.stage === null ? 'Locked' : stages[item.stage],
    text: normalize([item.character, item.meaning, ...item.readings].join('\n')),
  }))
  const levels = [...new Set(items.map(({ item }) => item.level))].sort((a, b) => a - b)
  return { items, levels }
}

function findPages(items, filters, threshold) {
  const query = normalize(filters.query)
  const groups = new Map()
  let count = 0
  for (const { item, type, stage, text } of items) {
    if (filters.type && filters.type !== type) continue
    if (filters.stage && filters.stage !== stage) continue
    if (filters.level && Number(filters.level) !== item.level) continue
    if (query && !text.includes(query)) continue
    if (!groups.has(item.level)) groups.set(item.level, { level: item.level, rows: {}, total: 0, known: 0 })
    const group = groups.get(item.level)
    group.rows[type] ??= []
    group.rows[type].push(item)
    group.total++
    if (item.stage >= threshold) group.known++
    count++
  }

  // Keep each level together. Bound both dense pages and sparse search results.
  const pages = []
  for (const group of [...groups.values()].sort((a, b) => a.level - b.level)) {
    let page = pages.at(-1)
    if (!page || page.groups.length >= 6 || page.total + group.total > 240) {
      page = { groups: [], total: 0, start: page ? page.start + page.total : 1 }
      pages.push(page)
    }
    page.groups.push(group)
    page.total += group.total
  }
  return { pages, count }
}

const field = 'min-w-0 h-11 rounded-xl border border-gray-700 bg-gray-900 text-gray-200 focus:outline-pink-300 [color-scheme:dark]'
const select = `${field} px-1 sm:px-3`
const pageButton = 'min-h-11 px-3 rounded-xl bg-gray-800 enabled:hover:bg-gray-700 disabled:opacity-40'

export default function StatsItems({ data, threshold, onSelect }) {
  const [filters, setFilters] = useState(defaults)
  const [index, setIndex] = useState(0)
  const results = useRef(null)
  const { items, levels } = useMemo(() => catalog(data), [data])
  const { pages, count } = useMemo(() => findPages(items, filters, threshold), [items, filters, threshold])
  const current = Math.min(index, pages.length - 1)
  const page = pages[current]

  function change(update) {
    setFilters(prev => ({ ...prev, ...update }))
    setIndex(0)
  }

  function go(next) {
    setIndex(next)
    results.current.focus({ preventScroll: true })
    results.current.scrollIntoView({ block: 'start' })
  }

  return (
    <div className="space-y-4">
      <section aria-label="Find items" className="rounded-2xl border border-gray-700 bg-gray-800 p-4 sm:p-5 space-y-3">
        <div className="relative">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
            className="pointer-events-none absolute top-3 left-3 w-5 h-5 text-gray-400">
            <circle cx="10" cy="10" r="6.5" /><path d="m15 15 6 6" />
          </svg>
          <input type="search" aria-label="Search Japanese, meanings or readings"
            placeholder="Word, meaning or reading" autoComplete="off" autoCapitalize="none" spellCheck={false}
            className={`${field} w-full pl-10 pr-2 placeholder:text-gray-400 placeholder:text-sm sm:placeholder:text-base`}
            value={filters.query} onChange={event => change({ query: event.target.value })} />
        </div>
        <div className="flex gap-1 rounded-xl p-1 bg-gray-900" role="group" aria-label="Item type">
          {Object.entries({ '': 'All', ...types }).map(([key, label]) => (
            <button key={key} aria-pressed={filters.type === key} onClick={() => change({ type: key })}
              className={`grow min-h-10 rounded-lg text-xs sm:text-sm font-medium transition-colors ${
                filters.type === key ? 'bg-pink-400/20 text-pink-300' : 'text-gray-300 hover:bg-gray-800'
              }`}>{label}</button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <select aria-label="Stage" className={select} value={filters.stage}
            onChange={event => change({ stage: event.target.value })}>
            <option value="">All stages</option>
            {['Locked', ...new Set(stages)].map(stage => <option key={stage}>{stage}</option>)}
          </select>
          <select aria-label="Level" className={select} value={filters.level}
            onChange={event => change({ level: event.target.value })}>
            <option value="">All levels</option>
            {levels.map(level => <option key={level} value={level}>Level {level}</option>)}
          </select>
        </div>
        <StageKey />
      </section>

      <div ref={results} tabIndex={-1} className="flex justify-between items-center gap-2 text-sm scroll-mt-4 focus:outline-none">
        <p role="status" className="text-gray-300 tabular-nums">
          {pages.length > 1 && `${number(page.start)}–${number(page.start + page.total - 1)} of `}
          {number(count)} {count === 1 ? 'item' : 'items'}
        </p>
        {Object.values(filters).some(Boolean) && (
          <button className="text-pink-300 hover:underline py-3 -my-3" onClick={() => change(defaults)}>Clear filters</button>
        )}
      </div>
      {!count && <p className="py-8 text-center text-gray-400">No matching items. Try another search or clear the filters.</p>}
      {page?.groups.map(({ level, rows, total, known }) => (
        <section key={level} className="rounded-2xl border border-gray-700 bg-gray-800 p-4 sm:p-5">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-lg font-bold">Level {level}</h3>
            <p className="text-sm text-gray-300 tabular-nums">
              <span className="text-pink-300 font-semibold">{known} / {total}</span> {thresholds[threshold]}
            </p>
          </div>
          <div className="h-1.5 rounded-full bg-gray-700 mt-2" aria-hidden="true">
            <div className="h-full rounded-full bg-pink-400" style={{ width: `${100 * known / total}%` }} />
          </div>
          {Object.entries(types).map(([type, label]) => rows[type] && (
            <div key={type} className="mt-4">
              <h4 className="text-sm font-medium text-gray-300 mb-2">
                {label} <span className="text-gray-400 ml-1">{rows[type].length}</span>
              </h4>
              <div className="flex flex-wrap gap-1.5">
                {rows[type].map(item => <Tile key={item.id} item={item} onSelect={onSelect} />)}
              </div>
            </div>
          ))}
        </section>
      ))}
      {pages.length > 1 && (
        <nav aria-label="Item pages" className="flex items-center justify-between text-sm text-gray-300">
          <button className={pageButton} disabled={current === 0} onClick={() => go(current - 1)}>← Previous</button>
          <span className="tabular-nums">Page {current + 1} of {pages.length}</span>
          <button className={pageButton} disabled={current === pages.length - 1} onClick={() => go(current + 1)}>Next →</button>
        </nav>
      )}
    </div>
  )
}
