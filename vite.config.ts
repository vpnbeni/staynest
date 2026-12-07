import { configDefaults, defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// The web app calls /v1 on its own origin, so the API's SameSite=Strict refresh cookie works locally.
// Start the API with `npm run api:dev`. No path rewrite: the cookie is scoped to /v1/auth.
const proxy = { '/v1': { target: process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:4000' } }

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: { proxy },
  preview: { proxy },
  test: {
    // The API's tests need their own setup; run them with `npm run api:test`.
    exclude: [...configDefaults.exclude, 'apps/**'],
  },
})
