import { importAll } from './library.ts'
import { loadSettings } from './settings.ts'
import { downloadThumbs } from './thumbs.ts'

// The web server imports every playlist's new videos shortly after it starts and then every few hours (Settings →
// "Import in the background" turns it off). Without that, it still finishes thumbnails an interrupted run left.

const FIRST_MS = 20_000
const EVERY_MS = 3 * 60 * 60_000

let started = false

export function startAutoImport() {
  if (started) return
  started = true
  const tick = () => {
    if (!loadSettings().auto) return
    importAll().then(
      (rs) => {
        const added = rs.reduce((n, r) => n + r.added, 0)
        if (added) console.log(`youtube: ${added} new video(s)`)
        for (const r of rs) if (r.error) console.warn(`youtube import of ${r.title}: ${r.error}`)
      },
      (err: Error) => console.warn(`youtube import: ${err.message}`),
    )
  }
  setTimeout(() => {
    if (loadSettings().auto) tick()
    else downloadThumbs().catch((err: Error) => console.warn(`youtube thumbnails: ${err.message}`))
  }, FIRST_MS).unref()
  setInterval(tick, EVERY_MS).unref()
}
