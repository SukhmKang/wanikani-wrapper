import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { apiJson } from '../utils/api.js'
import { buildStats, number, percent, thresholds } from '../utils/stats.js'
import { Milestones, Reference } from '../components/StatsGroups.jsx'
import { ItemDetails } from '../components/StatsTiles.jsx'
import ReadingProgress from '../components/ReadingProgress.jsx'
import StatsItems from '../components/StatsItems.jsx'
import landscape from '../components/StatsLandscape.svg'

const sections = {
  milestones: 'Milestones', reading: 'Reading', items: 'WaniKani',
  jlpt: 'JLPT', joyo: 'Jōyō', frequency: 'Frequency',
}

function Summary({ data, stats, threshold }) {
  const covered = data.kanji.filter(item => item.stage >= threshold).length
  return (
    <section className="relative isolate overflow-hidden rounded-2xl bg-[#272242] px-5 sm:px-8 py-6 sm:py-8">
      <img src={landscape} alt="" className="absolute -z-20 right-0 top-0 h-full max-w-none w-auto translate-x-[13%] sm:translate-x-0" />
      <div className="absolute -z-10 inset-0 bg-gradient-to-r from-[#272242] via-[#272242]/75 to-transparent sm:via-[#272242]/35 sm:to-75%" />
      <h2 className="text-pink-200 font-semibold text-sm">{threshold === 1 ? 'Kanji started' : 'Kanji at ' + thresholds[threshold]}</h2>
      <p className="mt-1.5 flex gap-2 items-baseline tabular-nums">
        <strong className="text-4xl sm:text-5xl tracking-tight">{number(covered)}</strong>
        <span className="text-lg text-purple-100/75">/ {number(data.kanji.length)}</span>
      </p>
      <div className="mt-4 h-1.5 w-[57%] max-w-72 rounded-full bg-white/15">
        <div className="bg-pink-300 rounded-full h-full" style={{ width: (covered * 100 / data.kanji.length) + '%' }} />
      </div>
      {stats.books.length > 0 && <p className="mt-4 text-sm text-purple-100">
        <b className="text-white">{percent(stats.novels.ratio)}</b> kanji coverage across {stats.books.length} novels
      </p>}
    </section>
  )
}

function Results({ data, threshold }) {
  const [params, setParams] = useSearchParams()
  const [item, setItem] = useState(null)
  const stats = useMemo(() => buildStats(data, threshold), [data, threshold])
  const currentLevel = data.kanji.reduce((n, i) => i.stage === null ? n : Math.max(n, i.level), 1)
  const section = Object.hasOwn(sections, params.get('view')) ? params.get('view') : 'milestones'
  const props = { stats, threshold, onSelect: setItem }
  const personal = section === 'milestones' || section === 'reading'
  return (
    <>
      <Summary data={data} stats={stats} threshold={threshold} />
      <nav aria-label="Stats views" className="my-5 sm:my-7 grid grid-cols-3 sm:grid-cols-6 gap-1 bg-gray-800 p-1 rounded-xl">
        {Object.entries(sections).map(([key, name]) => (
          <button key={key} type="button" aria-current={section === key ? 'page' : undefined}
            onClick={() => setParams(key === 'milestones' ? {} : { view: key }, { replace: true })}
            className={'rounded-lg py-3 text-[13px] sm:text-sm font-semibold transition-colors ' +
              (section === key ? 'bg-pink-600 text-white shadow' : 'text-gray-300 hover:text-white hover:bg-gray-700')}>
            {name}
          </button>
        ))}
      </nav>
      {personal && !stats.library.length ? (
        <p className="text-gray-300">No library has been added yet. Explore WaniKani or the kanji lists above.</p>
      ) : section === 'milestones' ? <Milestones {...props} />
        : section === 'reading' ? <ReadingProgress stats={stats} currentLevel={currentLevel} />
          : section === 'items' ? <StatsItems data={data} threshold={threshold} onSelect={setItem} />
            : <Reference key={section} section={section} {...props} />}
      {personal && <p className="mt-5 text-xs leading-relaxed text-gray-400">
        Coverage estimates kanji recognition in scanned novels and game excerpts. Repeats and kanji outside WaniKani count toward the total. OCR errors can affect the results.
      </p>}
      {item && <ItemDetails item={item} close={() => setItem(null)} library={stats.library} />}
    </>
  )
}

export default function StatsPage() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [threshold, setThreshold] = useState(5)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setLoading(true)
    setError('')
    apiJson('/api/stats', { signal, timeoutMs: 55000 }).then(result => {
      if (!result?.kanji?.length || !result.sources) throw new Error('No stats available yet.')
      if (!signal.aborted) setData(result)
    }).catch(err => {
      if (!signal.aborted) setError(err.message)
    }).finally(() => {
      if (!signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [refresh])

  return (
    <main className="max-w-4xl mx-auto px-4 sm:px-8 pt-3 sm:pt-6 pb-16">
      <header>
        <div className="flex justify-between gap-2 items-center text-sm text-gray-400">
          <Link className="flex items-center gap-1.5 py-3 hover:text-white" to="/">
            <svg aria-hidden="true" className="w-4 h-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7">
              <path d="M15 8H2m6-6L2 8l6 6" />
            </svg>Dashboard
          </Link>
          <button className="enabled:hover:text-white py-3" disabled={loading} onClick={() => setRefresh(n => n + 1)}>
            {loading ? 'Updating…' : 'Refresh'}
          </button>
        </div>
        <div className="mt-1 mb-5 flex items-center justify-between gap-2">
          <h1 className="text-3xl font-bold tracking-tight">Study stats</h1>
          <label className="flex items-center gap-2 text-gray-400 text-sm">
            <span className="hidden sm:inline">Count from</span>
            <select className="min-h-11 rounded-xl px-2 font-medium text-gray-100 bg-gray-800 border border-gray-700"
              aria-label="Count kanji from" value={threshold} onChange={e => setThreshold(Number(e.target.value))}>
              {Object.entries(thresholds).map(([value, name]) => <option value={value} key={value}>{name}</option>)}
            </select>
          </label>
        </div>
      </header>
      {loading && !data && <p role="status" className="p-8 rounded-2xl bg-gray-800 text-gray-300 text-center">Loading your WaniKani progress…</p>}
      {(error || data?.stale) && <div className="mb-4 rounded-xl bg-amber-950 p-4 text-amber-200 text-sm" role="alert">
        {error || 'WaniKani is temporarily unavailable.'} {data && 'Showing progress from ' + new Date(data.updated_at).toLocaleString() + '.'}
        <button disabled={loading} onClick={() => setRefresh(n => n + 1)} className="ml-2 underline">Retry</button>
      </div>}
      {data && <Results data={data} threshold={threshold} />}
    </main>
  )
}
