// Each test file gets an empty data dir, set before web/server/db/client.ts opens the database, and no homes to
// scan, so the real chats on this machine are never read.
import { mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

process.env.AILIB_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'ailib-test-'))
process.env.AILIB_HOMES = path.join(process.env.AILIB_DATA_DIR, 'no-homes')
process.env.NODE_ENV = 'test'
delete process.env.CLAUDE_SESSION_KEY
