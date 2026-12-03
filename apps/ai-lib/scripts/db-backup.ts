// A consistent copy of a SQLite database, safe while the web or MCP server has it open (WAL included).
//   pnpm tsx scripts/db-backup.ts <source.db> <dest.db>
import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export async function backupDb(source: string, dest: string) {
  mkdirSync(path.dirname(dest), { recursive: true })
  const db = new Database(source, { readonly: true, fileMustExist: true })
  try {
    await db.backup(dest)
  } finally {
    db.close()
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [source, dest] = process.argv.slice(2)
  if (!source || !dest) {
    console.error('usage: tsx scripts/db-backup.ts <source.db> <dest.db>')
    process.exit(1)
  }
  await backupDb(source, dest)
  console.log(`backed up ${source} → ${dest}`)
}
