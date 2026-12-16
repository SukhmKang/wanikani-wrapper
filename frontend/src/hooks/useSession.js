import { useEffect, useRef, useState } from 'react'
import { getAssignments, getSubjects, INITIAL_BATCH, invalidateStudyMaterial } from '../utils/studyData.js'
import { pendingReviewIds, submitReview, submitLesson } from '../utils/reviewSync.js'
import { beginRound, advance, learnNext } from '../utils/session.js'

const BACKGROUND_BATCH = 20

export function useSession(mode) {
  const [round, setRound] = useState(null)
  const [subjects, setSubjects] = useState({})
  const [error, setError] = useState('')
  const [count, setCount] = useState(0)
  const [load, setLoad] = useState(0)
  const [retry, setRetry] = useState(0)
  const completed = useRef(new Set())
  const advanced = useRef(null)
  const queued = useRef(null)
  const assignment = round?.items[round.learning ?? 0]
  const id = assignment?.subject_id
  const subject = subjects[id]

  function exclusions(extra = []) {
    // Keep query lengths bounded even after a long session.
    const recent = [...completed.current].slice(-50)
    return [...new Set([...extra, ...pendingReviewIds(mode), ...recent])].slice(0, 200)
  }

  useEffect(() => {
    let active = true
    setError('')
    setSubjects({})
    async function start() {
      const warmed = queued.current
      queued.current = null
      const rows = (warmed && await warmed) || await getAssignments(mode, {
        fresh: load > 0, exclude: mode === 'reviews' ? exclusions() : [],
      })
      if (!active) return
      const pending = pendingReviewIds(mode)
      const fresh = rows.filter(a => !completed.current.has(a.assignment_id) && !pending.has(a.assignment_id))
      const initial = await getSubjects(fresh.slice(0, INITIAL_BATCH).map(a => a.subject_id))
      if (!active) return
      setSubjects(Object.fromEntries(initial.map(item => [item.subject_id, item])))
      setRound(beginRound(fresh, mode))
      // Don't block the first card. A foreground miss below retries any failed chunk.
      for (let i = INITIAL_BATCH; active && i < fresh.length; i += BACKGROUND_BATCH) {
        const ids = fresh.slice(i, i + BACKGROUND_BATCH).map(a => a.subject_id)
        try {
          const items = await getSubjects(ids)
          if (active) setSubjects(prev => ({
            ...Object.fromEntries(items.map(item => [item.subject_id, item])), ...prev,
          }))
        } catch { /* A foreground request will display retry controls. */ }
      }
    }
    start().catch(err => { if (active) setError(err.message) })
    return () => { active = false }
  }, [mode, load])

  useEffect(() => {
    if (!id || subject) return
    let active = true
    getSubjects([id]).then(([item]) => {
      if (active) setSubjects(prev => ({ ...prev, [id]: item }))
    }).catch(err => { if (active) setError(err.message) })
    return () => { active = false }
  }, [id, subject, retry])

  useEffect(() => {
    // Once near the end of a large batch warm the next page, excluding all
    // still-active cards. A failed or empty prefetch is checked again on demand.
    if (mode !== 'reviews' || !round || round.items.length !== INITIAL_BATCH ||
        queued.current || navigator.connection?.saveData) return
    const exclude = exclusions(round.items.map(item => item.assignment_id))
    queued.current = getAssignments(mode, { fresh: true, exclude }).then(async rows => {
      if (!rows.length) return null
      await getSubjects(rows.slice(0, INITIAL_BATCH).map(a => a.subject_id))
      return rows
    }).catch(() => null)
  }, [round, mode])

  function reload() {
    setError('')
    if (assignment) setRetry(value => value + 1)
    else setLoad(value => value + 1)
  }

  function next(correct) {
    if (!subject || advanced.current === round) return
    advanced.current = round
    if (round.learning !== null) {
      setRound(learnNext(round))
      return
    }
    const updated = advance(round, correct, subject)
    if (updated.items.length < round.items.length) {
      completed.current.add(assignment.assignment_id)
      if (mode === 'lessons') submitLesson(assignment)
      else submitReview(assignment, assignment.meaning, assignment.reading)
      setCount(completed.current.size)
    }
    if (!updated.items.length && mode === 'reviews') {
      setRound(null)
      setLoad(value => value + 1)
    } else {
      setRound(updated)
    }
  }

  function updateMaterial(material) {
    invalidateStudyMaterial(id)
    setSubjects(prev => prev[id] ? { ...prev, [id]: { ...prev[id], study_material: material } } : prev)
  }

  return {
    assignment, count, round, error, next, reload, updateMaterial,
    item: subject && { ...subject, ...assignment },
  }
}
