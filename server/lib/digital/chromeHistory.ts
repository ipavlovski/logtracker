import Database from 'better-sqlite3'
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// Reading a Chrome `History` file (on a copy: Chrome keeps it locked while it runs). Nothing here touches the app's
// own databases, so it runs in the jobs worker (server/lib/jobs/), off the main thread.

/** Chrome's visit_time: microseconds since 1601-01-01 UTC. */
export const chromeTimeToMs = (t: number) => Math.round(t / 1000 - 11_644_473_600_000)

// Core transition types that aren't the user going to a page: frames loaded inside a page.
const SUBFRAME = new Set([3, 4])
const SKIP_URL = /^(chrome|chrome-extension|devtools|about|edge|data|blob|file):/i

export interface ChromeVisit {
  visitId: number
  at: number
  url: string
  title: string
}

/** Visits after `afterId` in a History file, oldest first. */
export const readVisits = (file: string, afterId: number): ChromeVisit[] => readNewVisits(file, afterId).visits

/**
 * Visits after `afterId` in a History file, oldest first. When the file's newest visit is older than `afterId`, the
 * profile was reset or made anew (its ids start over): `reset` is set and everything in it is returned.
 */
export function readNewVisits(file: string, afterId: number): { visits: ChromeVisit[]; reset: boolean } {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'chrome-history-'))
  try {
    const copy = path.join(dir, 'History')
    copyFileSync(file, copy)
    if (existsSync(file + '-journal')) copyFileSync(file + '-journal', copy + '-journal')
    const sqlite = new Database(copy, { readonly: true })
    try {
      const newest = (sqlite.prepare('SELECT max(id) AS id FROM visits').get() as { id: number | null }).id ?? 0
      const reset = afterId > 0 && newest < afterId
      const rows = sqlite
        .prepare(
          `SELECT v.id AS visitId, v.visit_time AS t, v.transition AS transition, u.url AS url, u.title AS title
           FROM visits v JOIN urls u ON u.id = v.url WHERE v.id > ? ORDER BY v.id`,
        )
        .all(reset ? 0 : afterId) as { visitId: number; t: number; transition: number; url: string; title: string }[]
      const visits = rows
        .filter((r) => !SUBFRAME.has(r.transition & 0xff) && !SKIP_URL.test(r.url))
        .map((r) => ({ visitId: r.visitId, at: chromeTimeToMs(r.t), url: r.url, title: r.title || r.url }))
      return { visits, reset }
    } finally {
      sqlite.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
