import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { and, desc, eq, gt, gte, like, lt, or, sql } from 'drizzle-orm'
import type { DayCount, ScanReport, WebVisitDTO } from '../../../shared/types.ts'
import { db } from '../../db/client.ts'
import { webVisits } from '../../db/schema.ts'
import { homes } from '@logtracker/ai-sources/sources.ts'
import { runJob } from '../jobs/run.ts'
import { applyRulesToNew, tagged } from '../taxonomy.ts'
import { noUndo } from '../undo.ts'
import { getSetting, setSetting } from '../settings.ts'
import { addChromeWatches } from './youtube.ts'

// Chrome history, read straight from each profile's `History` sqlite file (chromeHistory.ts, in the jobs worker). Visits are imported incrementally from the last visit id seen per profile; Chrome itself keeps about
// 90 days, so a scan every so often keeps the whole history. YouTube watch pages also go to the YouTube history.

export interface HistoryFile {
  /** "<user>/<profile directory>", e.g. "ip/Default". */
  profile: string
  file: string
}

/** The History file of every Chrome profile in the homes the AI scan uses (Windows profiles included under WSL). */
export function historyFiles(): HistoryFile[] {
  const out: HistoryFile[] = []
  for (const home of homes()) {
    for (const root of [path.join(home, 'AppData', 'Local', 'Google', 'Chrome', 'User Data'), path.join(home, '.config', 'google-chrome')]) {
      if (!existsSync(root)) continue
      let dirs: string[]
      try {
        dirs = readdirSync(root)
      } catch {
        continue
      }
      for (const dir of dirs) {
        const file = path.join(root, dir, 'History')
        if ((dir === 'Default' || dir.startsWith('Profile ')) && existsSync(file)) out.push({ profile: `${path.basename(home)}/${dir}`, file })
      }
    }
  }
  return out
}

const lastKey = (profile: string) => `chrome.lastVisit.${profile}`

let running: Promise<ScanReport> | null = null

/** Imports new visits from every profile. Concurrent calls share one run. */
export function scanChrome(files = historyFiles()): Promise<ScanReport> {
  return (running ??= doScan(files).finally(() => (running = null)))
}

async function doScan(files: HistoryFile[]): Promise<ScanReport> {
  const report: ScanReport = { added: 0, errors: [] }
  for (const { profile, file } of files) {
    try {
      const after = getSetting<number>(lastKey(profile), 0)
      const { visits, reset } = await runJob('readChromeVisits', file, after)
      if (!visits.length && !reset) continue
      // Not the user's change, whatever undo step happens to be open.
      noUndo(() => {
        db.transaction(() => {
          let fresh = visits
          if (reset) {
            // The profile's visit ids start over: the visits kept from before give theirs up (or new ones with the
            // same id would be taken for them), and what the file still has of them is not added again.
            db.update(webVisits).set({ chromeVisitId: sql`-${webVisits.id}` }).where(and(eq(webVisits.profile, profile), gt(webVisits.chromeVisitId, 0))).run()
            const have = new Set(db.select({ at: webVisits.at, url: webVisits.url }).from(webVisits).where(eq(webVisits.profile, profile)).all().map((r) => `${r.at}|${r.url}`))
            fresh = visits.filter((v) => !have.has(`${v.at}|${v.url}`))
          }
          for (const v of fresh)
            report.added += db.insert(webVisits).values({ profile, chromeVisitId: v.visitId, at: v.at, title: v.title, url: v.url }).onConflictDoNothing().run().changes
          setSetting(lastKey(profile), visits.at(-1)?.visitId ?? 0)
          addChromeWatches(fresh)
        })
      })
      applyRulesToNew('web', 'youtube')
    } catch (err) {
      report.errors.push(`${profile}: ${(err as Error).message}`)
    }
  }
  return report
}

/** Drops visits that look the same as a newer one kept in the same minute: same title and host (reloads, in-app
 *  navigation). Expects visits newest first. */
export function collapseRepeats(visits: WebVisitDTO[]): WebVisitDTO[] {
  const seen = new Set<string>()
  return visits.filter((v) => {
    const key = `${Math.floor(v.at / 60_000)}|${v.title}|${hostOf(v.url)}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/** The newest visits in [from, to), repeats collapsed; `more` when there are older ones than the `limit` read. */
export function listVisits(from: number, to: number, q?: string, limit = LIST_LIMIT): { visits: WebVisitDTO[]; more: boolean } {
  const text = q ? `%${q}%` : undefined
  const rows = db
    .select({ id: webVisits.id, at: webVisits.at, title: webVisits.title, url: webVisits.url, profile: webVisits.profile })
    .from(webVisits)
    .where(and(gte(webVisits.at, from), lt(webVisits.at, to), text ? or(like(webVisits.title, text), like(webVisits.url, text)) : undefined))
    .orderBy(desc(webVisits.at))
    .limit(limit + 1)
    .all()
  return { visits: collapseRepeats(tagged('web', rows.slice(0, limit))), more: rows.length > limit }
}

export interface TopCount {
  name: string
  count: number
}

/** The sites visited most in [from, to): visits per host, counted by the database. */
export function topSites(from: number, to: number, limit = 40): TopCount[] {
  return db.all<TopCount>(
    sql`WITH v AS (SELECT substr(url, instr(url, '://') + 3) AS rest FROM web_visits WHERE at >= ${from} AND at < ${to} AND instr(url, '://') > 0)
        SELECT CASE WHEN instr(rest, '/') > 0 THEN substr(rest, 1, instr(rest, '/') - 1) ELSE rest END AS name, count(*) AS count
        FROM v GROUP BY 1 HAVING name <> '' ORDER BY count DESC, name LIMIT ${limit}`,
  )
}

/** The channels watched most in [from, to). */
export function topChannels(from: number, to: number, limit = 40): TopCount[] {
  return db.all<TopCount>(sql`SELECT channel AS name, count(*) AS count FROM yt_watches WHERE at >= ${from} AND at < ${to} AND channel IS NOT NULL AND channel <> '' GROUP BY 1 ORDER BY count DESC, name LIMIT ${limit}`)
}

/** How many rows a list in the Digital tab reads at most (it says so when there are more). */
export const LIST_LIMIT = 5000

/** Rows per local day from `since` on, counted by the database. */
export function countPerDay(table: 'web_visits' | 'yt_watches', since: number): DayCount[] {
  return db.all<DayCount>(sql`SELECT date(at / 1000, 'unixepoch', 'localtime') AS date, count(*) AS count FROM ${sql.raw(table)} WHERE at >= ${since} GROUP BY 1 ORDER BY 1`)
}

export { chromeTimeToMs, readNewVisits, readVisits, type ChromeVisit } from './chromeHistory.ts'
