import { defineConfig, createLogger } from 'vite'
import react from '@vitejs/plugin-react'

const logger = createLogger()
const originalError = logger.error.bind(logger)
logger.error = (msg, options) => {
  // Bo qua log nhieu tren Windows khi trinh duyet dong tab / ngat WebSocket dot ngot (ECONNABORTED / ECONNRESET)
  if (
    typeof msg === 'string' &&
    (msg.includes('ws proxy error') || msg.includes('ws proxy socket error')) &&
    (msg.includes('ECONNABORTED') || msg.includes('ECONNRESET') || msg.includes('EPIPE'))
  ) {
    return
  }
  originalError(msg, options)
}

const BACKEND_TARGET = 'http://127.0.0.1:5000'

const ignoreTransientErrors = (err: any) =>
  ['ECONNABORTED', 'ECONNRESET', 'ECONNREFUSED', 'EPIPE'].includes(err?.code || '')

// https://vite.dev/config/
export default defineConfig({
  customLogger: logger,
  plugins: [react()],
  server: {
    host: 'localhost',
    allowedHosts: true,
    proxy: {
      '/api': {
        target: BACKEND_TARGET,
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on('error', (err: any) => {
            if (ignoreTransientErrors(err)) return
            console.log('[Proxy /api] error:', err?.message)
          })
        }
      },
      '/uploads': {
        target: BACKEND_TARGET,
        changeOrigin: true
      },
      '/socket.io': {
        target: BACKEND_TARGET,
        ws: true,
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on('error', (err: any) => {
            if (ignoreTransientErrors(err)) return
            console.log('[Proxy /socket.io] error:', err?.message)
          })
          proxy.on('proxyReqWs', (_proxyReq, _req, socket) => {
            socket.on('error', () => {})
          })
          proxy.on('open', (proxySocket) => {
            proxySocket.on('error', () => {})
          })
        }
      }
    }
  },
  optimizeDeps: {
    include: ['react-syntax-highlighter', 'react-syntax-highlighter/dist/esm/styles/prism']
  }
})
