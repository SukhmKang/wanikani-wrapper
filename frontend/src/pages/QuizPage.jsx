import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import SessionHeader from '../components/SessionHeader.jsx'
import Question from '../components/Question.jsx'
import LessonInfoScreen from '../components/LessonInfoScreen.jsx'
import { useSession } from '../hooks/useSession.js'
import { useReviewSync } from '../utils/reviewSync.js'

const AUDIO_KEY = 'wk-audio-muted'

function Lesson({ next, ...props }) {
  const start = useRef(null)
  useEffect(() => {
    function onKey(e) {
      if (e.key !== 'Enter' || e.isComposing || e.repeat || e.defaultPrevented ||
          e.target.closest?.('input, textarea, button, a, dialog, [contenteditable]')) return
      e.preventDefault()
      next()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [next])
  function swipe(e) {
    if (!start.current) return
    const point = e.changedTouches[0]
    const dx = start.current.clientX - point.clientX
    if (dx > Math.max(60, 1.5 * Math.abs(start.current.clientY - point.clientY))) next()
    start.current = null
  }
  return (
    <div onTouchStart={e => { start.current = e.touches[0] }} onTouchEnd={swipe}>
      <LessonInfoScreen onGotIt={next} {...props} />
    </div>
  )
}

export default function QuizPage({ mode }) {
  const navigate = useNavigate()
  const { count, round, item, error, next, reload, updateMaterial } = useSession(mode)
  const { pending, failed } = useReviewSync(mode)
  const [muted, setMuted] = useState(() => {
    try { return localStorage.getItem(AUDIO_KEY) === 'true' } catch { return false }
  })
  const remaining = round?.items.length ?? 0
  const learning = round && round.learning !== null
  const finished = round && !remaining

  function toggleAudio() {
    setMuted(!muted)
    try { localStorage.setItem(AUDIO_KEY, String(!muted)) } catch { /* Session preference only */ }
  }

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [round])

  if (error || finished) {
    return (
      <main className="min-h-[100dvh] grid place-items-center px-5">
        <section className="w-full max-w-sm rounded-2xl bg-gray-800 p-6 text-center space-y-4">
          {error ? (
            <>
              <h1 className="text-xl font-semibold">Couldn’t load {mode}</h1>
              <p role="alert" className="text-red-200">{error}</p>
              <button className="choice w-full bg-pink-600 hover:bg-pink-500" onClick={reload}>Retry</button>
            </>
          ) : (
            <>
              <h1 className="text-2xl font-semibold">{count ? 'Session finished' : 'No more items available'}</h1>
              <p className="text-gray-300">{count} {count === 1 ? 'item' : 'items'} completed this session</p>
              {pending > 0 && <p role="status" className="text-amber-200 text-sm">
                {pending} waiting to sync{failed ? '. Open sync status to review.' : '…'}
              </p>}
            </>
          )}
          <button onClick={() => navigate('/')} className="choice bg-gray-700 hover:bg-gray-600 w-full">Back to Dashboard</button>
        </section>
      </main>
    )
  }

  return (
    <div className="min-h-[100dvh] bg-gray-900">
      <SessionHeader mode={mode} completed={count} remaining={remaining}
        audioMuted={muted} toggleAudioMuted={toggleAudio} />
      <main className="px-3 sm:px-6 pt-4 sm:pt-8 pb-20 max-w-2xl mx-auto">
        {!item ? (
          <div role="status" className="rounded-2xl bg-gray-800 overflow-hidden text-gray-400 text-center">
            <div className="h-12 bg-gray-700 motion-safe:animate-pulse" />
            <p className="py-28">{round ? 'Loading item…' : count ? 'Checking for more reviews…' : 'Preparing ' + mode + '…'}</p>
          </div>
        ) : learning ? (
          <Lesson key={item.assignment_id} item={item} next={next}
            batchProgress={round.learning + 1} batchSize={round.batch}
            audioMuted={muted} onStudyMaterialUpdate={updateMaterial} />
        ) : (
          <Question key={[item.assignment_id, item.phase, item.meaning, item.reading].join('-')}
            item={item} next={next} audioMuted={muted} updateMaterial={updateMaterial} />
        )}
      </main>
    </div>
  )
}
