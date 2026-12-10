import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from './schema'

const url = process.env.DATABASE_URL ?? 'postgres://jinx:jinx@localhost:5433/jinx_day'

const globalForDb = globalThis as unknown as { __jinxSql?: postgres.Sql }
export const sqlClient = globalForDb.__jinxSql ?? postgres(url, { max: 10 })
if (process.env.NODE_ENV !== 'production') globalForDb.__jinxSql = sqlClient

export const db = drizzle(sqlClient, { schema, casing: 'snake_case' })
export type DB = typeof db
export type Tx = Parameters<Parameters<DB['transaction']>[0]>[0]
export type DbOrTx = DB | Tx

export { schema }
export * from './schema'
