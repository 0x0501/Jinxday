/** Apply pending migrations from ./drizzle (used by the `migrate` container before the app starts). */
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import postgres from 'postgres'

const url = process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL is not set')
const sql = postgres(url, { max: 1, onnotice: () => {} })
await migrate(drizzle(sql), { migrationsFolder: new URL('../drizzle', import.meta.url).pathname })
await sql.end()
console.log('[migrate] database is up to date')
