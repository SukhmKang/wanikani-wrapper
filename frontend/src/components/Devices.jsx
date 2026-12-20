import { useRef, useState } from 'react'
import { apiJson } from '../utils/api.js'
import { revokeSession, signOut } from '../utils/auth.js'
import { useSyncQueue } from '../utils/reviewSync.js'

function deviceName(ua) {
  const browser = /Edg/i.test(ua) ? 'Edge' : /Firefox|FxiOS/i.test(ua) ? 'Firefox'
    : /Chrome|CriOS/i.test(ua) ? 'Chrome' : /Safari/i.test(ua) ? 'Safari' : 'Browser'
  const os = /iPhone|iPad|Android|Windows|Macintosh|Linux/i.exec(ua)?.[0]
  return os ? browser + ' on ' + (os === 'Macintosh' ? 'Mac' : os) : browser
}

function timestamp(seconds) {
  return new Date(seconds * 1000).toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  })
}

export default function Devices({ email }) {
  const dialog = useRef(null)
  const [sessions, setSessions] = useState([])
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState('')
  const pending = useSyncQueue()

  async function open() {
    dialog.current.showModal()
    if (busy) return
    setBusy('loading')
    setSessions([])
    setError('')
    try {
      const data = await apiJson('/api/auth/sessions')
      if (!Array.isArray(data?.sessions)) throw new Error('Could not load devices.')
      setSessions(data.sessions)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(null)
    }
  }

  async function disconnect(id) {
    if (busy) return
    setBusy(id || 'logout')
    setError('')
    try {
      if (!id) return await signOut()
      await revokeSession(id)
      setSessions(current => current.filter(item => item.id !== id))
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <button type="button" onClick={open} className="flex items-center gap-2 py-3 px-2 text-sm text-gray-400 hover:text-white">
        <svg aria-hidden="true" className="w-4 h-4" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth={1.8} strokeLinecap="round">
          <rect x="2" y="4" width="15" height="12" rx="2" />
          <path d="M9 16v4m-4 0h7" />
          <rect x="14" y="9" width="8" height="12" rx="1.5" className="fill-gray-900" />
        </svg>
        Devices
      </button>
      <dialog ref={dialog} aria-labelledby="devices-title"
        className="m-auto w-[calc(100%-2rem)] max-w-md max-h-[85dvh] rounded-2xl border border-gray-700 bg-gray-900 p-5 text-white shadow-xl backdrop:bg-black/60">
        <div className="flex items-center justify-between gap-3">
          <h2 id="devices-title" className="font-semibold text-lg">Signed-in devices</h2>
          <button type="button" onClick={() => dialog.current.close()} className="p-2 text-sm text-gray-300 hover:text-white">Close</button>
        </div>
        <p className="text-sm text-gray-400 break-all">{email}</p>
        {error && <p role="alert" className="mt-4 text-sm text-red-300">{error}</p>}
        {busy === 'loading' && <p role="status" className="mt-5 text-sm text-gray-400">Checking devices…</p>}
        <ul className="mt-4 divide-y divide-gray-700">
          {sessions.map(session => (
            <li key={session.id} className="flex items-center justify-between gap-2 py-3 text-sm">
              <div>
                <p className="font-semibold">
                  {deviceName(session.user_agent)}
                  {session.current && <span className="ml-2 text-xs text-pink-300">This device</span>}
                </p>
                <p className="mt-1 text-xs text-gray-400">Signed in {timestamp(session.created_at)}</p>
                <p className="text-xs text-gray-400">{session.current
                  ? 'Expires ' + timestamp(session.expires_at)
                  : 'Last active ' + timestamp(session.last_seen_at)}</p>
              </div>
              {!session.current && (
                <button type="button" onClick={() => disconnect(session.id)} disabled={!!busy}
                  className="px-2 py-3 shrink-0 text-pink-300 hover:text-pink-200 disabled:opacity-50">
                  {busy === session.id ? 'Signing out…' : 'Sign out'}
                </button>
              )}
            </li>
          ))}
        </ul>
        {pending.length > 0 && (
          <p className="text-sm text-amber-200 mt-3">{pending.some(row => row.volatile)
            ? 'Keep this tab open until your results sync.'
            : 'Pending results will sync when you sign back in on this device.'}</p>
        )}
        <button type="button" onClick={() => disconnect()} disabled={!!busy}
          className="mt-4 w-full rounded-xl bg-gray-800 hover:bg-gray-700 py-3 font-medium disabled:opacity-50">
          {busy === 'logout' ? 'Signing out…' : 'Sign out of this device'}
        </button>
      </dialog>
    </>
  )
}
