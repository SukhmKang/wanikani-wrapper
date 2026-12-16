// The production site also forwards /api to the same VPS. Some networks
// resolve the frontend but fail to resolve the new API hostname.
const VPS = 'https://wk-api.sknitterinstance.com'
const FRONTEND = 'https://wanikani-wrapper.vercel.app'

export function createTransport(base, origin) {
  const canProxy = base === VPS && origin === FRONTEND
  let proxyUntil = 0

  return async function request(path, init) {
    const sameOrigin = () => fetch(path, { ...init, credentials: 'omit', cache: 'no-store' })
    const eligible = canProxy && path.startsWith('/api/')
    if (eligible && Date.now() < proxyUntil) return sameOrigin()
    try {
      return await fetch(base + path, init)
    } catch (err) {
      if (!eligible || !(err instanceof TypeError) || init.signal?.aborted ||
          navigator.onLine === false) throw err
      proxyUntil = Date.now() + 300_000
      // Never replay a possibly accepted write. The sync queue reconciles
      // uncertain progress before its own retry, which will use the proxy.
      if ((init.method || 'GET').toUpperCase() !== 'GET') throw err
      return sameOrigin()
    }
  }
}
