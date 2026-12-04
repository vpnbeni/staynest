import { createDatabase } from './client'
import { loadSourceListings, seed } from './seedData'

/** CLI: npm run db:seed. Refuses to touch production. */
if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed a production database.')
const url = process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL is not set')

const { data, warnings } = await loadSourceListings()
for (const warning of warnings) console.warn(`[data] ${warning}`)

const { db, close } = createDatabase(url, 1)
try {
  const result = await seed(db, data)
  console.log(`Seeded the cancellation policies, ${result.listings} listings and ${result.ranges} taken ranges.`)
} finally {
  await close()
}
