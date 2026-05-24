import React, { useEffect, useState } from 'react'
import { apiFetch, getAppPassword, setAppPassword } from '../utils/api.js'

export default function AuthGate({ children }) {
  const [unlocked, setUnlocked] = useState(() => Boolean(getAppPassword()))
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    function lock() {
      setUnlocked(false)
      setPassword('')
      setError('Passcode required')
    }
    window.addEventListener('app-auth-required', lock)
    return () => window.removeEventListener('app-auth-required', lock)
  }, [])

  async function handleSubmit(e) {
    e.preventDefault()
    const value = password.trim()
    if (!value) return

    setLoading(true)
    setError('')
    setAppPassword(value)

    try {
      const response = await apiFetch('/api/summary')
      if (!response.ok) {
        throw new Error(response.status === 401 ? 'Incorrect passcode' : `HTTP ${response.status}`)
      }
      setUnlocked(true)
      setPassword('')
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  if (unlocked) return children

  return (
    <div className="min-h-screen bg-gray-900 flex items-center justify-center px-4">
      <form onSubmit={handleSubmit} className="w-full max-w-sm bg-gray-800 rounded-2xl p-6 space-y-4">
        <div>
          <h1 className="text-2xl font-bold text-white">WaniKani</h1>
          <p className="text-gray-400 text-sm mt-1">Enter your app passcode</p>
        </div>

        <input
          type="password"
          value={password}
          onChange={e => setPassword(e.target.value)}
          autoFocus
          autoComplete="current-password"
          className="w-full bg-gray-700 border border-gray-600 rounded-xl px-4 py-3 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-pink-500 focus:border-pink-500"
          placeholder="Passcode"
        />

        {error && <p className="text-red-300 text-sm">{error}</p>}

        <button
          type="submit"
          disabled={loading || !password.trim()}
          className="w-full py-3 bg-pink-600 hover:bg-pink-500 disabled:bg-gray-700 disabled:text-gray-500 text-white font-semibold rounded-xl transition-all active:scale-95"
        >
          {loading ? 'Checking...' : 'Unlock'}
        </button>
      </form>
    </div>
  )
}
