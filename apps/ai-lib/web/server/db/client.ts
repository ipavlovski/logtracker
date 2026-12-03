import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as schema from './schema.ts'

// Resolved from this file, not the cwd: Claude Desktop starts the MCP server from wherever it likes.
// In the built server this file is bundled into dist/, so AILIB_ROOT (set by `pnpm start`) wins there.
const HERE = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = process.env.AILIB_ROOT ?? path.resolve(HERE, '../../..')
/** AILIB_DATA_DIR points tests at a temp dir. */
export const DATA_DIR = process.env.AILIB_DATA_DIR ?? path.join(ROOT, 'data')

mkdirSync(DATA_DIR, { recursive: true })

// The web server and the MCP server open this file at the same time; WAL + busy_timeout cover that.
export const sqlite = new Database(path.join(DATA_DIR, 'app.db'))
sqlite.pragma('journal_mode = WAL')
sqlite.pragma('busy_timeout = 5000')

export const db = drizzle(sqlite, { schema })

migrate(db, { migrationsFolder: path.join(ROOT, 'web/server/db/migrations') })
