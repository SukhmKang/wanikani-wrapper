import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// Start TLS while the app downloads. Same-origin and local builds need no hint.
function preconnectApi() {
  let origin
  return {
    name: 'preconnect-study-api',
    apply: 'build',
    configResolved({ env }) {
      if (env.VITE_API_BASE_URL?.startsWith('https://')) origin = new URL(env.VITE_API_BASE_URL).origin
    },
    transformIndexHtml() {
      if (!origin) return
      return [{
        tag: 'link', attrs: { rel: 'preconnect', href: origin, crossorigin: 'anonymous' },
        injectTo: 'head-prepend',
      }]
    },
  }
}

export default defineConfig({
  plugins: [
    react(),
    preconnectApi(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'WaniKani Client',
        short_name: 'WK Client',
        theme_color: '#111827',
        background_color: '#111827',
        display: 'standalone',
        orientation: 'portrait',
        scope: '/',
        start_url: '/',
        icons: []
      }
    })
  ],
  server: { port: 3000 }
})
