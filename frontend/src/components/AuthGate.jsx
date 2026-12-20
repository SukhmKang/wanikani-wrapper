import { useCallback, useEffect, useRef, useState } from 'react'
import { clearStudyScope, endSession, onAuthRequired } from '../utils/api.js'
import { getSession } from '../utils/auth.js'

function GoogleButton({ challenge, onCredential }) {
  const host = useRef(null)
  const [error, setError] = useState(false)
  const [ready, setReady] = useState(false)
  const demo = import.meta.env.DEV && challenge.client_id === 'demo'

  useEffect(() => {
    if (demo) return
    const node = host.current
    let active = true
    let script
    const timeout = setTimeout(fail, 15000)
    function fail() {
      clearTimeout(timeout)
      if (active) setError(true)
      active = false
    }
    function render() {
      if (!active) return
      clearTimeout(timeout)
      try {
        const id = window.google.accounts.id
        id.initialize({
          client_id: challenge.client_id,
          nonce: challenge.nonce,
          // Let Chrome show its own chooser when a popup would be blocked.
          // GIS uses the popup flow on browsers without FedCM support.
          use_fedcm_for_button: true,
          button_auto_select: false,
          ux_mode: 'popup',
          auto_select: false,
          callback: ({ credential }) => {
            if (!active) return
            if (!credential) return fail()
            active = false
            onCredential(credential)
          },
        })
        id.renderButton(node, {
          type: 'standard', theme: 'outline', size: 'large', text: 'signin_with',
          shape: 'pill', width: String(Math.min(node.clientWidth, 304)),
        })
        setReady(true)
      } catch { fail() }
    }

    if (window.google?.accounts?.id) render()
    else {
      script = document.createElement('script')
      script.src = 'https://accounts.google.com/gsi/client'
      script.async = true
      script.onload = render
      script.onerror = fail
      document.head.appendChild(script)
    }
    return () => {
      active = false
      clearTimeout(timeout)
      script?.remove()
      node.replaceChildren()
    }
  }, [challenge, demo, onCredential])

  if (demo) return (
    <button className="w-full py-3 bg-pink-600 rounded-xl" onClick={() => onCredential('demo')}>
      Sign in to demo
    </button>
  )
  if (error) return (
    <div role="alert">
      <p className="text-red-300 text-sm">Google sign-in couldn’t load. Check your connection and allow accounts.google.com.</p>
      <button onClick={() => onCredential()} className="mt-3 text-pink-300 font-semibold py-2">Retry</button>
    </div>
  )
  return (
    <div className="relative min-h-10">
      {!ready && <p role="status" className="absolute inset-0 py-2 text-gray-400">Loading Google sign-in…</p>}
      <div className="flex justify-center" ref={host} />
    </div>
  )
}

export default function AuthGate({ children }) {
  const [session, setSession] = useState(null)
  const [error, setError] = useState('')
  const run = useRef(0)

  const verify = useCallback(async (credential, background = false) => {
    const id = ++run.current
    if (!background) {
      setError('')
      setSession(null)
    }
    try {
      const next = await getSession(credential)
      if (run.current !== id) return
      if (!next.authenticated) clearStudyScope()
      setSession(next)
    } catch (err) {
      // A temporary outage must not interrupt an already verified offline quiz.
      if (run.current === id && !background) setError(err.message)
    }
  }, [])

  useEffect(() => {
    // Don't request a competing login nonce when another tab signs out.
    let deferred = false
    function lock() {
      deferred = document.hidden
      if (!deferred) return verify()
      run.current++
      setSession(null)
      setError('')
    }
    function resume() { if (deferred && !document.hidden) lock() }
    const unsubscribe = onAuthRequired(lock)
    document.addEventListener('visibilitychange', resume)
    lock()
    return () => {
      run.current++
      document.removeEventListener('visibilitychange', resume)
      unsubscribe()
    }
  }, [verify])

  const expires = session?.expires_at
  useEffect(() => {
    if (!expires) return
    function refresh() {
      if (Date.now() >= expires * 1000) endSession()
      else if (!document.hidden && navigator.onLine !== false) verify(undefined, true)
    }
    function restored(event) { if (event.persisted) refresh() }
    // Expire locally even while offline. Poll only visible sessions to notice
    // remote sign-outs when a user is studying entirely from the local cache.
    const poll = setInterval(refresh, 60_000)
    // A 30-day cookie outlives the largest browser timer.
    let deadline
    function checkExpiry() {
      const remaining = expires * 1000 - Date.now()
      if (remaining <= 0) endSession()
      else deadline = setTimeout(checkExpiry, Math.min(remaining, 2_000_000_000))
    }
    checkExpiry()
    window.addEventListener('pageshow', restored)
    window.addEventListener('online', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(poll)
      clearTimeout(deadline)
      window.removeEventListener('pageshow', restored)
      window.removeEventListener('online', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [expires, verify])

  if (session?.authenticated) return children(session)

  return (
    <main className="min-h-screen min-h-[100dvh] bg-gray-900 flex items-center justify-center p-5">
      <section className="w-full max-w-sm bg-gray-800 rounded-3xl p-7 sm:p-9 text-center shadow-lg">
        <span aria-hidden="true" className="inline-grid place-items-center bg-pink-600 text-3xl font-bold w-14 h-14 rounded-2xl">学</span>
        <h1 className="text-3xl font-bold tracking-tight text-white mt-4">WaniKani</h1>
        {error ? (
          <div className="mt-5">
            <p role="alert" className="text-red-300 text-sm">{error}</p>
            <button onClick={() => verify()} className="mt-4 rounded-xl bg-pink-600 hover:bg-pink-500 px-6 py-3 font-semibold">
              Try again
            </button>
          </div>
        ) : session ? (
          <>
            <p className="text-gray-300 text-sm mt-2 mb-7">Sign in to continue studying.</p>
            <GoogleButton challenge={session} onCredential={verify} />
          </>
        ) : <p role="status" className="mt-4 text-gray-400 text-sm">Checking your session…</p>}
      </section>
    </main>
  )
}
