import { configDefaults, defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  test: {
    // The API's tests need their own setup; run them with `npm run api:test`.
    exclude: [...configDefaults.exclude, 'apps/**'],
  },
})
