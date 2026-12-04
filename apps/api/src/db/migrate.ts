import { fileURLToPath } from 'node:url'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { createDatabase } from './client'

/** Applies pending migrations. Safe to run on every deploy: applied ones are recorded and skipped. */
const url = process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL is not set')

const { db, close } = createDatabase(url, 1)
try {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)) })
  console.log('Migrations applied')
} finally {
  await close()
}
