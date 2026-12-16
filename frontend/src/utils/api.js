import { createTransport } from './transport.js'

const PASSWORD = 'wk-app-password'
const SESSION = 'wk-login-id'
export const API_BASE_URL = (import.meta.env?.VITE_API_BASE_URL || '').replace(/\/+$/, '')

const request = createTransport(API_BASE_URL, globalThis.location?.origin)

// Support restricted storage contexts without treating a failed write as a login.
const volatile = new Map()
function read(key) {
  if (volatile.has(key)) return volatile.get(key)
  try { return localStorage.getItem(key) } catch { return null }
}

function write(key, value) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
    volatile.delete(key)
  } catch {
    volatile.set(key, value)
  }
}

export function getAppPassword() {
  return read(PASSWORD) || ''
}

function sessionId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),
    value => value.toString(16).padStart(2, '0')).join('')
}

export function getAuthScope() {
  // A random namespace also works for sessions created by the old client.
  let id = read(SESSION)
  if (!id) {
    id = sessionId()
    write(SESSION, id)
  }
  return `${API_BASE_URL}:${id}`
}

export function setAppPassword(password) {
  if (password !== getAppPassword()) write(SESSION, sessionId())
  write(PASSWORD, password)
}

export function clearAppPassword() {
  write(PASSWORD, null)
  write(SESSION, null)
  window.dispatchEvent(new Event('app-auth-required'))
}

export function onAuthRequired(lock) {
  function onStorage(event) {
    if (event.key === PASSWORD || event.key === null) lock()
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener('app-auth-required', lock)
  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener('app-auth-required', lock)
  }
}

function requestSignal(signal, timeoutMs) {
  if (typeof AbortSignal.timeout === 'function') {
    const timeout = AbortSignal.timeout(timeoutMs)
    if (!signal) return timeout
    if (typeof AbortSignal.any === 'function') return AbortSignal.any([signal, timeout])
  }
  // Older Safari versions lack AbortSignal.any. Keep the deadline active while
  // the browser reads the response body as well as the initial headers.
  const controller = new AbortController()
  const abort = () => controller.abort(signal.reason)
  if (signal?.aborted) abort()
  else signal?.addEventListener('abort', abort, { once: true })
  setTimeout(() => {
    signal?.removeEventListener('abort', abort)
    controller.abort(new DOMException('Request timed out', 'TimeoutError'))
  }, timeoutMs)
  return controller.signal
}

export async function apiFetch(path, options = {}) {
  const { timeoutMs = 20000, signal, ...init } = options
  const password = getAppPassword()
  const headers = new Headers(init.headers)
  if (password && !headers.has('X-App-Password')) headers.set('X-App-Password', password)

  const response = await request(path, {
    ...init, headers, signal: requestSignal(signal, timeoutMs),
  })
  // A delayed response from a previous login must not clear the new session.
  if (response.status === 401 && password && password === getAppPassword() &&
      headers.get('X-App-Password') === password) clearAppPassword()
  return response
}

export async function apiJson(path, options) {
  let response
  try {
    response = await apiFetch(path, options)
    if (response.ok) return await response.json()
  } catch (error) {
    if (error.name === 'AbortError') throw error
    if (error.name === 'TimeoutError') throw new Error('The server took too long. Try again.')
    if (error instanceof SyntaxError) throw new Error('The server returned an unexpected response.')
    throw new Error('Could not connect. Check your connection and try again.')
  }
  if (response.status === 403) {
    const body = await response.json().catch(() => null)
    if (typeof body?.detail === 'string' && /hibernat/i.test(body.detail)) {
      throw new Error(body.detail)
    }
  }
  const messages = {
    401: 'Incorrect passcode',
    403: 'WaniKani denied access. Sign in at wanikani.com to check your account, then retry.',
    429: 'WaniKani is busy. Wait a moment and try again.',
  }
  throw new Error(messages[response.status] || `Could not load data (HTTP ${response.status}).`)
}
