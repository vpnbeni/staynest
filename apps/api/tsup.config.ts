import { defineConfig } from 'tsup'

// Bundles the API into dist/, inlining @staynest/shared (it ships TypeScript source). npm packages stay external.
export default defineConfig({
  entry: { server: 'src/server.ts', worker: 'src/worker.ts', migrate: 'src/db/migrate.ts' },
  format: 'esm',
  platform: 'node',
  target: 'node20',
  noExternal: [/^@staynest\//],
  sourcemap: true,
  clean: true,
})
