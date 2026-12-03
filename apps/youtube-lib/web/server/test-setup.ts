// Each test file gets an empty data dir, set before web/server/db/client.ts opens the database.
import { mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

process.env.YTLIB_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'ytlib-test-'))
process.env.NODE_ENV = 'test'
delete process.env.YOUTUBE_API_KEY
