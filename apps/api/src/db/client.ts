import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from './schema'

export type Database = ReturnType<typeof createDatabase>['db']

/** One connection pool per process. Put PgBouncer / RDS Proxy in front once several instances share Postgres. */
export function createDatabase(url: string, max = 10) {
  const client = postgres(url, { max, idle_timeout: 30, connect_timeout: 10 })
  const db = drizzle(client, { schema, casing: 'snake_case' })
  return { db, client, close: () => client.end({ timeout: 5 }) }
}
