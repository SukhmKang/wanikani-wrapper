import { apiJson, endSession, postJson } from './api.js'

export async function getSession(credential) {
  const data = credential
    ? await postJson('/api/auth/google', { credential })
    : await apiJson('/api/auth/session')
  // Only a positive, unexpired server response can mount the dashboard and
  // start background sync. Never use browser storage or decode a Google JWT.
  if (data?.authenticated === true && typeof data.email === 'string' && data.email &&
      Number.isFinite(data.expires_at) && data.expires_at * 1000 > Date.now()) return data
  if (!credential && data?.authenticated === false && data.client_id && data.nonce) return data
  throw new Error('Could not verify your session. Try signing in again.')
}

export async function signOut() {
  const result = await postJson('/api/auth/logout')
  if (result?.ok !== true) throw new Error('Could not confirm sign-out. Try again.')
  endSession()
}

export async function revokeSession(id) {
  const result = await postJson('/api/auth/revoke', { id })
  if (result?.ok !== true) throw new Error('Could not sign out this device. Try again.')
}
