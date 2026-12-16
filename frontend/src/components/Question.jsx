import { useEffect, useRef, useState } from 'react'
import { toHiragana } from 'wanakana'
import { checkMeaning, checkReading } from '../utils/answerCheck.js'
import { checkAlternative, overrideAcceptance } from '../utils/meaning.js'
import { needsReading } from '../utils/session.js'
import MnemonicPanel from './MnemonicPanel.jsx'
import QuizCard from './QuizCard.jsx'
import UndoButton from './UndoButton.jsx'

const confirmed = ['correct', 'incorrect', 'blacklisted']

// One mounted Question owns one attempt. Navigation, undo and human decisions
// all retire its request before any new answer can use the same controls.
export default function Question({ item, next, audioMuted, updateMaterial }) {
  const [result, setResult] = useState({ state: 'idle' })
  const [slow, setSlow] = useState(false)
  const request = useRef(null)
  const audio = useRef(null)
  const { state } = result
  const meaning = item.phase === 'meaning'
  const readingNext = meaning && needsReading(item)
  const choices = meaning ? item.meanings : item.readings
  const expected = choices.find(x => x.primary) || choices[0]
  const answer = meaning ? expected?.meaning : expected?.reading
  const touch = useRef(null)
  const done = confirmed.includes(state)
  const checking = state === 'checking'
  const warning = state === 'reading-in-meaning' || state === 'wrong-reading-type'

  useEffect(() => () => {
    request.current?.abort()
    audio.current?.pause()
  }, [])

  useEffect(() => {
    if (!checking) return
    const timer = setTimeout(() => setSlow(true), 150)
    return () => clearTimeout(timer)
  }, [checking])

  useEffect(() => {
    const url = item.pronunciation_audios?.[0]?.url
    if (audioMuted || state !== 'correct' || readingNext || !url) return
    const clip = new Audio(url)
    audio.current = clip
    clip.play().catch(() => {})
    return () => clip.pause()
  }, [audioMuted, state, readingNext, item.pronunciation_audios])

  function select(newState) {
    request.current?.abort()
    request.current = null
    setSlow(false)
    setResult({ state: newState })
  }

  function markWrong() {
    if (result.ai) overrideAcceptance(result.hash)
    select('incorrect')
  }

  async function submit(input) {
    if (state !== 'idle' || request.current) return
    const match = meaning ? checkMeaning(input, item) : checkReading(input, item)
    if (match.blacklisted) return select('blacklisted')
    if (match.correct) return select('correct')
    if (!meaning) {
      setResult({ ...match, state: match.wrongReadingType ? 'wrong-reading-type' : 'wrong-check' })
      return
    }
    if (/[ぁ-ヿ]/.test(input) || item.readings.some(r => toHiragana(r.reading) === toHiragana(input))) {
      return select('reading-in-meaning')
    }
    const controller = new AbortController()
    request.current = controller
    setResult({ state: 'checking' })
    const decision = await checkAlternative(input, item, controller.signal).catch(() => null)
    if (controller.signal.aborted || request.current !== controller) return
    request.current = null
    setResult(decision?.accepted
      ? { state: 'correct', ai: true, hash: decision.hash }
      : { state: 'wrong-check', unavailable: !decision })
  }

  useEffect(() => {
    function onKey(e) {
      if (e.defaultPrevented || e.isComposing || e.repeat || e.target.closest?.('input, textarea, [contenteditable], dialog')) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && state !== 'idle') {
        e.preventDefault()
        select('idle')
      } else if (e.key === 'Escape' && (warning || checking || state === 'wrong-check')) {
        e.preventDefault()
        select('idle')
      } else if (e.key === 'Enter' && done && !e.target.closest?.('button, a')) {
        e.preventDefault()
        next(state === 'correct')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [state, next, done, warning, checking])

  function swipe(e) {
    const start = touch.current
    touch.current = null
    if (!start || state === 'idle') return
    const end = e.changedTouches[0]
    const dx = end.clientX - start.clientX
    if (Math.abs(dx) < Math.max(60, Math.abs(end.clientY - start.clientY) * 1.5)) return
    if (dx < 0 && done) next(state === 'correct')
    if (dx > 0) select('idle')
  }

  return (
    <div className="w-full space-y-4"
      onTouchStart={e => { touch.current = e.touches[0] }} onTouchEnd={swipe}>
      <QuizCard item={item} questionType={item.phase} answerState={state}
        correctAnswer={answer} onSubmit={submit}>
        {(checking || state === 'wrong-check') && (
          <div>
            <div className="flex gap-2">
              <button onClick={() => select('idle')} className="choice bg-gray-600 hover:bg-gray-500">Typo</button>
              <button onClick={() => select('correct')} className="choice bg-emerald-700 hover:bg-emerald-600">Accept</button>
              <button onClick={markWrong} className="choice bg-red-700 hover:bg-red-600">Wrong</button>
            </div>
            <p role="status" className="mt-3 min-h-5 text-center text-sm text-gray-300">
              {checking ? (slow ? 'Checking meaning…' : '') : result.unavailable
                ? 'AI unavailable. You can grade this answer.' : 'Choose how to count this answer.'}
            </p>
          </div>
        )}
        {warning && (
          <div className="space-y-3">
            <p role="status" className="text-sm text-yellow-200">
              {meaning ? 'That looks like a reading. Try the English meaning.' :
                `That’s the ${result.wrongReadingType}. Try ${result.expectedTypes.join(' or ') || 'another reading'}.`}
            </p>
            <button onClick={() => select('idle')} className="choice w-full bg-gray-600 hover:bg-gray-500">Try again</button>
          </div>
        )}
        {done && (
          <div className="flex gap-2">
            <button onClick={() => next(state === 'correct')} className="choice bg-white text-gray-900 hover:bg-gray-100">
              {state === 'correct' ? readingNext ? 'Reading →' : 'Next Item' : 'Next'}
            </button>
            {result.ai && <button className="px-2 text-sm font-medium text-white" onClick={markWrong}>Mark wrong</button>}
            <UndoButton onUndo={() => select('idle')} />
          </div>
        )}
      </QuizCard>
      {done && (
        <MnemonicPanel item={item} questionType={item.phase}
          audioEnabled={!audioMuted && !readingNext} onStudyMaterialUpdate={updateMaterial} />
      )}
    </div>
  )
}
