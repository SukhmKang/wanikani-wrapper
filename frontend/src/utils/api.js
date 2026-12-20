// A random browser-local namespace for study caches, never a credential.
const SCOPE = 'wk-login-id'

// Remove the passcode left by earlier releases before any requests run.
try { localStorage.removeItem('wk-app-password') } catch { /* storage optional */ }

// Private browsing can disable storage.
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

export function getAuthScope() {
  let id = read(SCOPE)
  if (!id) {
    id = crypto.randomUUID()
    write(SCOPE, id)
  }
  return id
}

export function clearStudyScope() {
  // Deliberately keep completed, unsynced work on this device.
  write(SCOPE, null)
  write('wk-dashboard-v1', null)
}

export function endSession() {
  clearStudyScope()
  window.dispatchEvent(new Event('wk-session-ended'))
}

export function onAuthRequired(lock) {
  function onStorage(event) {
    if (event.key === null || (event.key === SCOPE && !event.newValue)) {
      window.dispatchEvent(new Event('wk-session-ended'))
    }
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener('wk-session-ended', lock)
  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener('wk-session-ended', lock)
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
  if (!path.startsWith('/api/')) throw new Error('Invalid API path')
  const check = path === '/api/auth/session'
  const scope = check ? read(SCOPE) : path !== '/api/auth/google' && getAuthScope()
  const headers = new Headers(init.headers)
  headers.set('X-WK-Request', '1')

  const response = await fetch(path, {
    ...init, headers, signal: requestSignal(signal, timeoutMs),
    credentials: 'same-origin', mode: 'same-origin', cache: 'no-store', redirect: 'error',
  })
  // A delayed response from a previous login must not clear the new session.
  const denied = response.status === 401 || (check && response.status === 403)
  if (denied && scope && scope === read(SCOPE)) endSession()
  return response
}

export function postJson(path, body = {}) {
  return apiJson(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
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
  if (path === '/api/auth/google') {
    if (response.status === 403) throw new Error('This account does not have access. Choose the authorized Google account.')
    if ([400, 401, 422].includes(response.status)) throw new Error('Google sign-in expired or could not be verified. Try again.')
  }
  if (response.status === 403) {
    if (path.startsWith('/api/auth/')) throw new Error('Open the app at its authorized address and try again.')
    const body = await response.json().catch(() => null)
    if (typeof body?.detail === 'string' && /hibernat/i.test(body.detail)) {
      throw new Error(body.detail)
    }
  }
  const messages = {
    401: 'Please sign in again.',
    403: 'WaniKani denied access. Sign in at wanikani.com to check your account, then retry.',
    429: 'The server is busy. Wait a moment and try again.',
  }
  throw new Error(messages[response.status] || `Could not load data (HTTP ${response.status}).`)
}
