import { useMemo, useState } from 'react'
import { nextGoal, number, percent } from '../utils/stats.js'
import { TileGrid } from './StatsTiles.jsx'

// A small spine and a single glyph help distinguish titles on compact screens.
const inks = ['#e79974', '#69bea9', '#cb95e4', '#96b6ef', '#e08199', '#79c6d8', '#e6bb6f', '#97adcf']
function Cover({ group, ink }) {
  if (group.kind === 'game') return (
    <svg aria-hidden="true" viewBox="0 0 40 44" className="w-9 h-11 sm:w-10" fill="none">
      <path d="M4 2H30L38 10V40Q38 42 36 42H4Q2 42 2 40V4Q2 2 4 2" fill={ink}/>
      <path d="M8 2H27V13H8Z" fill="#10182b" opacity=".8"/><path fill="#fff" d="M21 2h4v8h-4z" opacity=".65"/>
      <rect x="8" y="18" width="24" height="20" rx="2" fill="#10182b" opacity=".84"/>
      <path d="M13 27h4v-4h2v4h4v2h-4v4h-2v-4h-4z" fill={ink}/><circle cx="27" cy="26" r="1.5" fill={ink}/>
    </svg>
  )
  const glyph = [...group.subtitle].find(c => /\p{Unified_Ideograph}/u.test(c)) || group.title[0]
  return (
    <span lang="ja" aria-hidden="true" style={{ background: ink }}
      className="relative grid place-items-center shrink-0 h-12 w-9 sm:h-14 sm:w-10 pl-1 text-xl font-serif text-gray-900 font-bold rounded-r-md rounded-l-sm shadow-md overflow-hidden">
      <span className="absolute inset-y-0 left-0 w-1.5 bg-black/20 border-r border-white/30" />
      <span className="absolute bottom-0 left-1.5 right-0 h-1 bg-white/30" />
      {glyph}
    </span>
  )
}

function Gain({ group, goal, onSelect }) {
  const { target, remaining, missing } = goal
  const [showAll, setShowAll] = useState(false)
  const take = target && showAll ? remaining : Math.min(6, remaining || 6)
  return (
    <>
      <div className="text-sm text-gray-300">
        <strong className="text-white">{number(group.hits)} of {number(group.total)}</strong> kanji appearances covered
        <span className="text-gray-400"> · {number(group.known)} of {number(group.rows.length)} distinct kanji</span>
      </div>
      {!!group.outside && <p className="text-sm text-gray-400 mt-1">{number(group.outside)} appearances are outside WaniKani.</p>}
      {missing.length > 0 ? (
        <div className="my-5">
          <h3 className="font-semibold">{target ? remaining + ' kanji to reach ' + target + '%' : 'Most frequent gaps in WaniKani'}</h3>
          <p className="mt-1 text-sm text-gray-400">Ranked by how often they appear in this {group.kind === 'game' ? 'sample' : 'book'}.</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mt-3">
            {missing.slice(0, take).map(item => (
              <button key={item.character} onClick={() => onSelect(item)}
                className="flex gap-2 items-center text-left bg-gray-900 hover:bg-gray-700 rounded-xl p-2.5">
                <span className="text-2xl text-pink-200" lang="ja">{item.character}</span>
                <span className="min-w-0">
                  <span className="block truncate text-sm">{item.meaning}</span>
                  <span className="block text-gray-400 text-xs">{number(item.count)}× · Lv {item.level}</span>
                </span>
              </button>
            ))}
          </div>
          {remaining > 6 && (
            <button onClick={() => setShowAll(!showAll)} aria-expanded={showAll}
              className="text-sm font-semibold text-pink-300 hover:text-pink-200 mt-1 py-3">
              {showAll ? 'Show fewer' : 'Show all ' + remaining + ' kanji for this goal'}
            </button>
          )}
        </div>
      ) : <p className="my-4 text-emerald-300 text-sm">All WaniKani kanji covered.</p>}
    </>
  )
}

function Group({ group, i, threshold, onSelect }) {
  const [open, setOpen] = useState(false)
  const { title, subtitle, kind, total, known, ratio } = group
  const goal = useMemo(() => kind && nextGoal(group, threshold), [group, kind, threshold])
  const ink = kind ? inks[i % inks.length] : '#f472b6'
  return (
    <section className={open ? 'bg-white/[.02]' : ''}>
      <h3>
        <button aria-expanded={open} onClick={() => setOpen(!open)}
          className="flex gap-3 sm:gap-5 items-center w-full px-4 py-4 sm:px-6 sm:py-5 text-left hover:bg-white/[.035] focus-visible:-outline-offset-2">
          {kind && <Cover group={group} ink={ink} />}
          <span className="flex-1 min-w-0 flex flex-col sm:flex-row sm:items-center sm:gap-5 gap-2">
            <span className="flex gap-1 items-start justify-between sm:w-[46%]">
              <span>
                <span className="block text-[15px] sm:text-base font-semibold leading-tight">{title}</span>
                <span className="block text-xs sm:text-sm text-gray-400 mt-1" lang={kind === 'book' ? 'ja' : undefined}>
                  {kind ? subtitle : number(known) + ' / ' + number(total) + ' kanji'}
                </span>
              </span>
              <span className="text-sm font-semibold sm:hidden tabular-nums">{percent(ratio)}</span>
            </span>
            <span className="sm:flex-1">
              <span className="block h-2 rounded-full bg-gray-700">
                <span className="block h-full rounded-full" style={{ width: (ratio * 100) + '%', background: ink }} />
              </span>
              {kind && (
                <span className="block mt-1.5 text-xs text-gray-300">
                  {goal.target ? goal.remaining + ' kanji to ' + goal.target + '%'
                    : goal.missing.length ? goal.missing.length + ' left in WK'
                      : group.outside ? 'All WK kanji covered' : '✓ Complete'}
                </span>
              )}
            </span>
            <span className="hidden sm:block text-right w-16 tabular-nums font-semibold">{percent(ratio)}</span>
          </span>
          <svg aria-hidden="true" className={'w-4 h-4 shrink-0 text-gray-400 transition-transform ' + (open ? 'rotate-180' : '')}
            viewBox="0 0 16 16" stroke="currentColor" fill="none" strokeWidth="1.7"><path d="m3 6 5 5 5-5" /></svg>
        </button>
      </h3>
      {open && (
        <div className="px-4 pb-5 sm:px-6 sm:pb-6">
          {kind && <Gain group={group} goal={goal} onSelect={onSelect} />}
          <TileGrid group={group} threshold={threshold} onSelect={onSelect} />
        </div>
      )}
    </section>
  )
}

export function Groups({ groups, threshold, onSelect }) {
  return (
    <div className="rounded-2xl overflow-hidden border border-gray-700/80 bg-gray-800 divide-y divide-gray-700/80">
      {groups.map((group, i) => <Group key={group.title} group={group} i={i} threshold={threshold} onSelect={onSelect} />)}
    </div>
  )
}

const descriptions = {
  jlpt: ['JLPT', 'Estimated kanji by test level. Each group shows only the kanji added at that level.'],
  joyo: ['Jōyō', 'The 2,136 common-use kanji, grouped by the grade in which they’re taught in Japan.'],
  frequency: ['Newspaper frequency', 'Each list includes every kanji from rank 1 through the selected rank.'],
}

export function Reference({ section, stats, threshold, onSelect }) {
  const groups = stats[section]
  const [title, description] = descriptions[section]
  const [known, total] = (section === 'frequency' ? groups.slice(-1) : groups)
    .reduce(([k, t], g) => [k + g.known, t + g.total], [0, 0])
  return (
    <>
      <div className="flex flex-wrap justify-between gap-2 items-baseline">
        <h2 className="font-bold text-xl">{title}</h2>
        <p className="font-semibold text-pink-300 tabular-nums">{number(known)} / {number(total)} kanji</p>
      </div>
      <p className="mt-1 mb-4 text-sm text-gray-400">{description}</p>
      <Groups groups={groups} threshold={threshold} onSelect={onSelect} />
      <p className="mt-5 text-xs leading-relaxed text-gray-400 [&_a]:underline">
        {section === 'jlpt' ? <>Unofficial estimates by <a href="https://www.tanos.co.uk/jlpt/skills/kanji/">Jonathan Waller (Tanos)</a> via <a href="https://github.com/davidluzgouveia/kanji-data">kanji-data</a>.</>
          : <>Adapted from <a href="https://www.edrdg.org/wiki/index.php/KANJIDIC_Project">KANJIDIC2</a> © James William Breen and <a href="https://www.edrdg.org/edrdg/licence.html">EDRDG</a> · <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>.</>}
      </p>
    </>
  )
}

export function Milestones({ stats, threshold, onSelect }) {
  const [kind, setKind] = useState('book')
  const novels = kind === 'book'
  const groups = stats.library.filter(g => g.kind === kind)
  return (
    <>
      <div className="flex justify-between items-center gap-3 flex-wrap">
        <h2 className="font-bold text-xl">Your library</h2>
        <div className="inline-flex rounded-xl p-1 bg-gray-800 text-sm font-medium" role="group" aria-label="Library">
          {[['book', 'Novels'], ['game', 'Pokémon']].map(([key, text]) => (
            <button key={key} aria-pressed={key === kind} onClick={() => setKind(key)}
              className={'py-2 px-3.5 rounded-lg ' + (kind === key ? 'text-white bg-gray-600' : 'text-gray-300 hover:text-white')}>{text}</button>
          ))}
        </div>
      </div>
      <p className="text-sm text-gray-400 mt-2 mb-4">
        {novels ? 'Coverage counts repeats. Open a novel to see the kanji that bring you closest to your next goal.'
          : 'Based on your Japanese study excerpts. Open a game to see which kanji you’ll encounter most often.'}
      </p>
      <Groups key={kind} groups={groups} threshold={threshold} onSelect={onSelect} />
    </>
  )
}
