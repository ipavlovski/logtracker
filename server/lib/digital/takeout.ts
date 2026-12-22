import { isZip, withZip } from '../zip.ts'

// Reading Google Takeout's YouTube watch history (a zip, or its watch-history.json). Nothing here touches the app's
// databases, so it runs in the jobs worker (server/lib/jobs/): the file can be hundreds of MB of JSON.

export interface TakeoutItem {
  header?: string
  title?: string
  titleUrl?: string
  subtitles?: { name?: string }[]
  time?: string
}

export const isWatchHistory = (data: unknown): data is TakeoutItem[] =>
  Array.isArray(data) && data.slice(0, 20).some((x) => typeof (x as TakeoutItem)?.titleUrl === 'string' && /^Watched /.test((x as TakeoutItem).title ?? ''))

/** The watch history in a Takeout zip or a watch-history.json; throws when the file is neither. */
export function readTakeout(name: string, data: Uint8Array): TakeoutItem[] {
  const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  const parse = (text: string) => {
    const items = JSON.parse(text) as unknown
    if (!isWatchHistory(items)) throw new Error(`${name}: not a YouTube watch history (Takeout → YouTube → history, JSON format)`)
    // Only what addTakeout reads crosses back from the worker.
    return items.map(({ title, titleUrl, subtitles, time }) => ({ title, titleUrl, subtitles: subtitles?.slice(0, 1), time }))
  }
  if (!isZip(buf)) return parse(buf.toString('utf8'))
  return withZip(buf, (members) => {
    const m = members.find((x) => /watch-history\.json$/i.test(x.name))
    if (!m) throw new Error(`${name}: no watch-history.json inside (export YouTube history as JSON)`)
    return parse(m.read().toString('utf8'))
  })
}
