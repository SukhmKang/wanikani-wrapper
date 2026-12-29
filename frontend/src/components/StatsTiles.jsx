import { useEffect, useRef, useState } from 'react'
import { number } from '../utils/stats.js'

const stages = {
  Locked: 'bg-gray-700 text-gray-300',
  Lesson: 'bg-gray-500 text-white',
  Apprentice: 'bg-pink-400 text-gray-950',
  Guru: 'bg-purple-400 text-gray-950',
  Master: 'bg-blue-400 text-gray-950',
  Enlightened: 'bg-cyan-300 text-gray-950',
  Burned: 'bg-amber-300 text-gray-950',
  'Outside WK': 'bg-gray-900 text-gray-400 border border-dashed border-gray-500',
}
export const rank = ['Lesson', 'Apprentice', 'Apprentice', 'Apprentice', 'Apprentice', 'Guru', 'Guru', 'Master', 'Enlightened', 'Burned']
const label = item => !item.id ? 'Outside WK' : rank[item.stage] || 'Locked'

export function StageKey({ outside = false }) {
  return (
    <div className="flex gap-x-3 gap-y-1.5 flex-wrap text-xs text-gray-300">
      {Object.entries(stages).filter(([stage]) => outside || stage !== 'Outside WK').map(([stage, color]) => (
        <span key={stage} className="inline-flex items-center gap-1">
          <span aria-hidden="true" className={'rounded-sm w-2.5 h-2.5 ' + color} /> {stage}
        </span>
      ))}
    </div>
  )
}

export function Tile({ item, onSelect }) {
  const name = [item.character, item.meaning, label(item)].filter(Boolean).join(' · ')
  return (
    <button type="button" title={name} aria-label={name} onClick={() => onSelect(item)}
      className={'min-w-9 min-h-9 px-1.5 rounded-md font-semibold hover:brightness-110 ' + stages[label(item)]}>
      <span lang="ja">{item.character}</span>
    </button>
  )
}

export function ItemDetails({ item, close, library }) {
  const dialog = useRef(null)
  useEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])
  const appearances = item.type && item.type !== 'kanji' ? [] : library
    .filter(g => g.counts[item.character]).sort((a, b) => b.counts[item.character] - a.counts[item.character])
  return (
    <dialog ref={dialog} aria-labelledby="item-name" onClose={close}
      onClick={e => { if (e.target === dialog.current) dialog.current.close() }}
      className="m-auto w-[calc(100%-2rem)] max-w-sm max-h-[80dvh] rounded-2xl border border-gray-700 bg-gray-900 text-white shadow-xl backdrop:bg-black/70">
      <div className="p-5">
        <div className="flex items-center justify-between text-sm text-gray-300">
          <span className="capitalize">{item.type?.replace('_', ' ') || 'Outside WaniKani'}</span>
          <button className="p-2 -m-2 hover:text-white" onClick={() => dialog.current.close()}>Close</button>
        </div>
        <div className="py-6 text-center">
          <h2 id="item-name" className="text-5xl font-bold break-all" lang="ja">{item.character}</h2>
          <p className="mt-4 font-semibold text-lg">{item.meaning}</p>
          {!!item.readings?.length && <p className="mt-1 text-pink-300" lang="ja">{item.readings.join('、')}</p>}
          {item.id && <p className="mt-2 text-sm text-gray-400">WaniKani level {item.level} · {label(item)}</p>}
        </div>
        {appearances.length > 0 && (
          <>
            <h3 className="text-xs text-gray-400 font-semibold tracking-wider uppercase mb-2">In your library</h3>
            <ul className="divide-y divide-gray-800">
              {appearances.map(g => (
                <li key={g.title + g.subtitle} className="flex gap-2 justify-between py-2 text-sm">
                  <span>{g.title}</span>
                  <span className="text-gray-300 tabular-nums">{number(g.counts[item.character])}×</span>
                </li>
              ))}
            </ul>
          </>
        )}
        <a target="_blank" rel="noreferrer" className="block mt-3 rounded-xl bg-gray-800 py-3 text-center text-sm font-semibold hover:bg-gray-700"
          href={'https://jisho.org/search/' + encodeURIComponent(item.character + (item.type && item.type !== 'kanji' ? '' : ' #kanji'))}>
          Look up on Jisho ↗
        </a>
      </div>
    </dialog>
  )
}

export function TileGrid({ group, threshold, onSelect }) {
  const [filter, setFilter] = useState('all')
  const [limit, setLimit] = useState(120)
  const visible = group.rows.filter(row => {
    if (filter === 'missing') return row.id && !(row.stage >= threshold)
    if (filter === 'covered') return row.stage >= threshold
    if (filter === 'outside') return !row.id
    return true
  })
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 justify-between">
        <select className="rounded-lg px-2 py-2 bg-gray-900 border border-gray-600 text-sm min-h-10"
          aria-label="Kanji filter" value={filter} onChange={event => { setFilter(event.target.value); setLimit(120) }}>
          <option value="all">All kanji</option>
          <option value="missing">Still to learn in WK</option>
          <option value="covered">Covered</option>
          <option value="outside">Outside WK</option>
        </select>
        <span className="text-sm text-gray-400">{number(visible.length)} kanji</span>
      </div>
      <StageKey outside />
      <div className="flex gap-1.5 flex-wrap">
        {visible.slice(0, limit).map(item => <Tile key={item.character} item={item} onSelect={onSelect} />)}
      </div>
      {!visible.length && <p className="text-gray-400 text-sm">No kanji in this group.</p>}
      {visible.length > limit && (
        <button onClick={() => setLimit(limit + 240)} className="w-full rounded-xl bg-gray-700 py-3 text-sm font-semibold hover:bg-gray-600">
          Show more · {number(visible.length - limit)} left
        </button>
      )}
    </div>
  )
}
