import React, { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import Devices from '../components/Devices.jsx'
import { useSyncQueue } from '../utils/reviewSync.js'
import { getAssignments, getLevel, getSummary, prefetchSession, readDashboard } from '../utils/studyData.js'

function nextReview(when) {
  const minutes = Math.ceil((Date.parse(when) - Date.now()) / 60000)
  if (!Number.isFinite(minutes) || minutes < 1) return null
  if (minutes < 60) return `Next in ${minutes}m`
  if (minutes < 1440) return `Next in ${Math.floor(minutes / 60)}h ${minutes % 60}m`
  return `Next in ${Math.floor(minutes / 1440)}d`
}

function StudyCard({ mode, count, next }) {
  const navigate = useNavigate()
  const reviews = mode === 'reviews'
  const title = reviews ? 'Reviews' : 'Lessons'
  const warm = () => { if (count) prefetchSession(mode) }
  const color = reviews
    ? 'bg-pink-600 hover:bg-pink-500 focus-visible:ring-pink-300'
    : 'bg-purple-600 hover:bg-purple-500 focus-visible:ring-purple-300'
  return (
    <section className="bg-gray-800 rounded-2xl p-5 sm:p-6">
      <div className="flex items-center justify-between mb-5">
        <div>
          <h2 className="text-gray-300 text-sm font-medium uppercase tracking-wide">{title}</h2>
          <div className="flex items-baseline gap-3 mt-1">
            <span className="text-5xl font-bold text-white tabular-nums">
              {count ?? <span aria-label="Loading" className="text-gray-600">—</span>}
            </span>
            {count === 0 && next && <span className="text-gray-400 text-sm">{nextReview(next)}</span>}
          </div>
        </div>
        <div className={`p-4 rounded-2xl ${reviews ? 'bg-pink-600/20 text-pink-400' : 'bg-purple-600/20 text-purple-400'}`}>
          <svg aria-hidden="true" className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
            {reviews
              ? <path d="M9 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3M9 3h6v4H9zM8 14l3 3 5-6" />
              : <path d="M12 7Q7 4 2 6v13q5-2 10 1 5-3 10-1V6q-5-2-10 1v13" />}
          </svg>
        </div>
      </div>
      <button
        onClick={() => navigate('/' + mode)}
        onFocus={warm} onPointerEnter={warm} onPointerDown={warm}
        disabled={!count}
        className={`w-full py-3 rounded-xl font-semibold text-lg transition-colors focus-visible:ring-2 ${count ? color : 'bg-gray-700 text-gray-400'}`}
      >
        {count == null ? `Checking ${mode}…` : count === 0 ? `No ${title} Available` : `Start ${title}`}
      </button>
    </section>
  )
}

export default function Dashboard({ email }) {
  const [summary, setSummary] = useState(readDashboard)
  const [level, setLevel] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const request = useRef(0)
  const lastWarmedCount = useRef(null)
  const syncing = useSyncQueue().some(row => !row.error && row.next !== null)

  function load(fresh = false, resume = false) {
    const run = ++request.current
    setLoading(true)
    setError('')
    getLevel({ fresh }).then(value => {
      if (request.current === run) setLevel(value)
    }).catch(() => { /* Level is optional and never delays studying. */ })
    getSummary({ fresh }).then(value => {
      if (request.current !== run) return
      setSummary(value)
      if (value.lessons === null) {
        getAssignments('lessons', { fresh }).then(rows => {
          if (request.current === run) setSummary({ ...value, lessons: rows.length })
        }).catch(() => {
          if (request.current === run) setError('Could not check the lesson limit. Refresh to retry.')
        })
      }
      // Keep resume cheap when a tab is repeatedly backgrounded. Intent on
      // either card still asks for a fresh queue after the 30s prefetch TTL.
      if (!syncing && value.reviews && (!resume || value.reviews !== lastWarmedCount.current)) {
        lastWarmedCount.current = value.reviews
        prefetchSession('reviews')
      }
    }).catch(err => {
      if (request.current === run) setError(err.message)
    }).finally(() => {
      if (request.current === run) setLoading(false)
    })
  }

  useEffect(() => {
    load()
    let timer
    function schedule(resume) {
      request.current++
      clearTimeout(timer)
      timer = setTimeout(() => load(false, resume), 200)
    }
    function onChange() {
      // Refresh once when the queue drains, even on a slow connection.
      if (!syncing) schedule(false)
    }
    function onResume() {
      if (!document.hidden) schedule(true)
    }
    window.addEventListener('wk-study-updated', onChange)
    window.addEventListener('online', onResume)
    document.addEventListener('visibilitychange', onResume)
    return () => {
      request.current++
      clearTimeout(timer)
      window.removeEventListener('wk-study-updated', onChange)
      window.removeEventListener('online', onResume)
      document.removeEventListener('visibilitychange', onResume)
    }
  }, [syncing])

  // Refresh the empty queue when the next review becomes due.
  useEffect(() => {
    if (summary?.reviews !== 0 || !summary.nextReviews) return
    const wait = Date.parse(summary.nextReviews) - Date.now()
    if (!Number.isFinite(wait) || wait <= 0 || wait > 2_000_000_000) return
    const timer = setTimeout(() => { if (!document.hidden) load(true) }, wait + 1000)
    return () => clearTimeout(timer)
  }, [summary, syncing])

  return (
    <main className="min-h-screen min-h-[100dvh] bg-gray-900 flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <header className="flex items-center justify-between gap-3 mb-7">
          <h1 className="text-3xl font-bold tracking-tight text-white">WaniKani</h1>
          {level && (
            <span className="px-3 py-1.5 bg-gray-800 text-pink-300 text-sm font-semibold rounded-full">
              Level {level}
            </span>
          )}
        </header>
        <div className="space-y-4" aria-busy={loading}>
          <StudyCard mode="reviews" count={summary?.reviews} next={summary?.nextReviews} />
          <StudyCard mode="lessons" count={summary?.lessons} />
        </div>
        {error && (
          <div role="alert" className="rounded-xl bg-red-950/60 text-red-200 px-4 py-3 mt-4 text-sm">
            {summary && <p className="font-medium mb-1">Showing saved counts</p>}
            {error}
          </div>
        )}
        <Link to="/stats" className="group mt-4 flex items-center gap-3 rounded-2xl bg-gray-800 px-5 sm:px-6 py-4 hover:bg-gray-700 transition-colors">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-6 w-6 text-pink-300" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2">
            <path d="M4 19V9m5 10V5m5 14v-7m5 7V3" />
          </svg>
          <span className="grow font-semibold">Stats &amp; milestones</span>
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5 text-gray-400 group-hover:text-white" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="m9 6 6 6-6 6" />
          </svg>
        </Link>
        <footer className="flex items-center justify-between gap-2 mt-3">
          <button
            onClick={() => load(true)}
            disabled={loading}
            className="px-2 py-3 text-gray-400 enabled:hover:text-white text-sm transition-colors flex items-center justify-center gap-2"
          >
            <svg aria-hidden="true" className={`w-4 h-4 ${loading ? 'motion-safe:animate-spin' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            <span role="status">{loading ? (summary ? 'Updating counts…' : 'Loading dashboard…') : error ? 'Retry' : 'Refresh'}</span>
          </button>
          <Devices email={email} />
        </footer>
      </div>
    </main>
  )
}
