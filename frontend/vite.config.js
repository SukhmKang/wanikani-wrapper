import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      workbox: { navigateFallbackDenylist: [/^\/api(?:\/|$)/] },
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
  // Keep development cookies and request origins identical to the SPA's.
  server: {
    port: 3000,
    proxy: { '/api': { target: process.env.WK_API_PROXY || 'http://127.0.0.1:8000' } },
  }
})
