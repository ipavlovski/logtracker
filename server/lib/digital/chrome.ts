import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { and, desc, gte, like, lt, or } from 'drizzle-orm'
import type { ScanReport, WebVisitDTO } from '../../../shared/types.ts'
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
      const visits = await runJob('readChromeVisits', file, after)
      if (!visits.length) continue
      // Not the user's change, whatever undo step happens to be open.
      noUndo(() => {
        db.transaction(() => {
          for (const v of visits)
            report.added += db.insert(webVisits).values({ profile, chromeVisitId: v.visitId, at: v.at, title: v.title, url: v.url }).onConflictDoNothing().run().changes
          setSetting(lastKey(profile), visits.at(-1)!.visitId)
        })
        addChromeWatches(visits)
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

export function listVisits(from: number, to: number, q?: string, limit = 2000): WebVisitDTO[] {
  const text = q ? `%${q}%` : undefined
  const rows = db
    .select({ id: webVisits.id, at: webVisits.at, title: webVisits.title, url: webVisits.url, profile: webVisits.profile })
    .from(webVisits)
    .where(and(gte(webVisits.at, from), lt(webVisits.at, to), text ? or(like(webVisits.title, text), like(webVisits.url, text)) : undefined))
    .orderBy(desc(webVisits.at))
    .limit(limit)
    .all()
  return collapseRepeats(tagged('web', rows))
}

export { chromeTimeToMs, readVisits, type ChromeVisit } from './chromeHistory.ts'
