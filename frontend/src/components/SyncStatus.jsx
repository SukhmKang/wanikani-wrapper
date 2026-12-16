import React, { useEffect, useRef, useState } from 'react'
import { discardResult, retrySync, startSync, useSyncQueue } from '../utils/reviewSync.js'

export default function SyncStatus() {
  const queue = useSyncQueue()
  const [slow, setSlow] = useState(false)
  const [confirm, setConfirm] = useState(null)
  const dialog = useRef(null)
  const pending = queue.length > 0
  const errors = queue.filter(row => row.error)
  const volatile = queue.some(row => row.volatile)

  useEffect(startSync, [])
  useEffect(() => {
    if (!pending) {
      setSlow(false)
      setConfirm(null)
      return
    }
    const timer = setTimeout(() => setSlow(true), 1200)
    return () => clearTimeout(timer)
  }, [pending])

  if (!pending) return null
  const warning = errors.length > 0 || volatile
  return (
    <>
      {(warning || slow) && (
        <button type="button" onClick={() => dialog.current?.showModal()}
          className={`fixed z-40 left-3 bottom-3 rounded-full px-3 py-2 text-xs font-medium shadow-md border ${warning
            ? 'border-amber-400/50 bg-gray-900 text-amber-200' : 'border-gray-600 bg-gray-800 text-gray-200'}`}
          style={{ bottom: 'max(env(safe-area-inset-bottom), 12px)' }}>
          {volatile ? 'Keep this tab open' : warning ? `${queue.length} waiting to sync` : `Syncing ${queue.length}…`}
        </button>
      )}
      <dialog ref={dialog} aria-labelledby="sync-title" onClose={() => setConfirm(null)}
        onKeyDown={e => e.stopPropagation()}
        className="m-auto w-[calc(100%-2rem)] max-w-sm max-h-[75dvh] rounded-2xl border border-gray-700 bg-gray-900 p-5 text-white shadow-xl backdrop:bg-black/60">
        <div className="flex items-center justify-between gap-3">
          <h2 id="sync-title" className="font-semibold text-lg">Sync with WaniKani</h2>
          <button type="button" onClick={() => dialog.current.close()} className="p-2 text-sm text-gray-200">Close</button>
        </div>
        <p className="mt-2 text-sm text-gray-300" role="status">
          {queue.length} {queue.length === 1 ? 'result is' : 'results are'} waiting for confirmation.
          {' '}{volatile ? 'Storage is unavailable. Keep this tab open until sync finishes.' :
            'Saved on this device. Reconnect to resume. Before retrying, the app checks whether WaniKani already advanced the item.'}
        </p>
        {errors.length > 0 && (
          <button type="button" onClick={() => { setConfirm(null); retrySync() }}
            className="mt-4 w-full rounded-xl bg-pink-600 px-4 py-3 font-medium">Retry sync</button>
        )}
        {errors.map(row => (
          <div key={row.key} className="mt-4 border-t border-gray-700 pt-3 text-sm">
            <p className="font-medium">{row.body.mode === 'lessons' ? 'Lesson' : 'Review'} · Subject {row.body.subject_id}</p>
            <p className="mt-1 text-amber-200">{row.error}</p>
            {row.next === null && (confirm === row.key ? (
              <div className="mt-2">
                <p className="text-gray-300">Remove this local result? Unsynced work will be lost.</p>
                <button type="button" onClick={() => setConfirm(null)} className="mr-4 py-2">Cancel</button>
                <button type="button" onClick={() => { discardResult(row.key); setConfirm(null) }}
                  className="py-2 text-red-300">Discard result</button>
              </div>
            ) : (
              <button type="button" onClick={() => setConfirm(row.key)} className="mt-1 py-2 text-gray-400">Remove local copy…</button>
            ))}
          </div>
        ))}
      </dialog>
    </>
  )
}
