import { loadSettings } from '../settings.ts'
import { scanLocal } from './importer.ts'

// The web server scans every source shortly after it starts and then every few minutes, so chats show up without
// opening the page (and the MCP tools see them). A scan of unchanged sources is cheap: files are fingerprinted.

const FIRST_MS = 15_000
const EVERY_MS = 10 * 60_000

let started = false

export function startAutoScan() {
  if (started) return
  started = true
  const tick = () => {
    if (!loadSettings().autoScan) return
    scanLocal().catch((err) => console.error('auto scan failed:', err))
  }
  setTimeout(tick, FIRST_MS).unref()
  setInterval(tick, EVERY_MS).unref()
}
