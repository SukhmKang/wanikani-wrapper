const AUTH_STORAGE_KEY = 'wk-app-password'

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL

export function getAppPassword() {
  return localStorage.getItem(AUTH_STORAGE_KEY) || ''
}

export function setAppPassword(password) {
  localStorage.setItem(AUTH_STORAGE_KEY, password)
}

export function clearAppPassword() {
  localStorage.removeItem(AUTH_STORAGE_KEY)
  window.dispatchEvent(new CustomEvent('app-auth-required'))
}

export async function apiFetch(path, options = {}) {
  const password = getAppPassword()
  const headers = new Headers(options.headers || {})

  if (password) {
    headers.set('X-App-Password', password)
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
  })

  if (response.status === 401) {
    clearAppPassword()
  }

  return response
}
