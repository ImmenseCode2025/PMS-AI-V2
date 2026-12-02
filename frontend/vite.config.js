import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'

const ROOT = fileURLToPath(new URL('.', import.meta.url))

function originOf(url) {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

// Content-Security-Policy for the PRODUCTION BUILD ONLY (ISO 27001 A.8.26).
// The dev server relies on inline scripts for HMR / React Refresh, so it must
// not get this policy. frame-ancestors / report-uri are ignored in a <meta>
// CSP; nginx sends those (see deploy/nginx/parkai.conf).
//
// - script-src: own bundle, /ios-viewport.js, /tailwind-config.js and the
//   Tailwind Play CDN (index.html loads it; it needs no eval).
// - style-src 'unsafe-inline': the Tailwind CDN injects <style> at runtime and
//   several views render <style> blocks (keyframes).
// - img/media/connect: the API (snapshots) and camera/AI service (MJPEG
//   /stream/, WebSocket /ws) origins from VITE_API_BASE / VITE_CAMERA_AI_BASE.
function buildCsp(env) {
  const apiOrigin = originOf(env.VITE_API_BASE || 'http://127.0.0.1:9000')
  const cameraOrigin = originOf(env.VITE_CAMERA_AI_BASE || 'http://127.0.0.1:9001')
  const httpOrigins = [...new Set([apiOrigin, cameraOrigin].filter(Boolean))]
  const wsOrigins = [...new Set(httpOrigins.map((o) => o.replace(/^http/, 'ws')))]
  const join = (...parts) => [...new Set(parts.flat())].join(' ')

  const directives = {
    'default-src': ["'self'"],
    'script-src': join("'self'", 'https://cdn.tailwindcss.com'),
    'style-src': join("'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'),
    'font-src': join("'self'", 'data:', 'https://fonts.gstatic.com'),
    'img-src': join("'self'", 'data:', 'blob:', httpOrigins),
    'media-src': join("'self'", 'blob:', httpOrigins),
    'connect-src': join("'self'", httpOrigins, wsOrigins),
    'worker-src': join("'self'", 'blob:'),
    'manifest-src': ["'self'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
  }
  return Object.entries(directives)
    .map(([k, v]) => `${k} ${Array.isArray(v) ? v.join(' ') : v}`)
    .join('; ')
}

function cspPlugin(env) {
  const policy = buildCsp(env)
  return {
    name: 'pms-csp-meta',
    apply: 'build',
    transformIndexHtml() {
      // head-prepend: a <meta> CSP only covers elements that come after it.
      return [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: policy },
          injectTo: 'head-prepend',
        },
      ]
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ROOT, 'VITE_')
  return {
    plugins: [react(), cspPlugin(env)],
  }
})
