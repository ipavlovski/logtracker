import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { SettingsDTO } from '../../../shared/types.ts'
import { DATA_DIR } from '../db/client.ts'

// data/settings.json.

export interface Settings {
  autoScan: boolean
}

const file = () => path.join(DATA_DIR, 'settings.json')

export function loadSettings(): Settings {
  try {
    const saved = existsSync(file()) ? (JSON.parse(readFileSync(file(), 'utf8')) as Partial<Settings> & { claudeSessionKey?: string }) : {}
    // A claude.ai session key saved by an earlier version: claude.ai turned it away anyway (Logtracker fetches now),
    // so it isn't kept on disk.
    if ('claudeSessionKey' in saved) {
      delete saved.claudeSessionKey
      writeFileSync(file(), JSON.stringify(saved, null, 2))
    }
    return { autoScan: saved.autoScan ?? true }
  } catch {
    return { autoScan: true }
  }
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const next = { ...loadSettings(), ...patch }
  writeFileSync(file(), JSON.stringify(next, null, 2))
  return next
}

export function publicSettings(): SettingsDTO {
  return { autoScan: loadSettings().autoScan }
}
