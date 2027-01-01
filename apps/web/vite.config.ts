/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'FINRUNTIME_')
  const backend = env.FINRUNTIME_DEV_API_TARGET || 'http://127.0.0.1:8000'
  const forward = { target: backend, changeOrigin: false }
  const proxy = {
    '/api': forward,
    '/healthz': forward,
    '/readyz': forward,
    '/mcp': forward,
    '/.well-known/oauth-protected-resource': forward,
  }
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: { '@': '/src' },
    },
    server: { host: 'localhost', port: 5173, strictPort: true, proxy },
    preview: { proxy },
    test: {
      globals: true,
      environment: 'jsdom',
      setupFiles: ['./tests/setup.ts'],
      css: true,
    },
  }
})
