import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { SettingsDTO } from '../../../shared/types.ts'
import { DATA_DIR } from '../db/client.ts'

// data/settings.json. The claude.ai session key is a secret: the page only ever sees its last characters.

export interface Settings {
  autoScan: boolean
  /** claude.ai's `sessionKey` cookie, for the live claude.ai sync. */
  claudeSessionKey?: string
}

const file = () => path.join(DATA_DIR, 'settings.json')

export function loadSettings(): Settings {
  try {
    return { autoScan: true, ...(existsSync(file()) ? (JSON.parse(readFileSync(file(), 'utf8')) as Partial<Settings>) : {}) }
  } catch {
    return { autoScan: true }
  }
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const next = { ...loadSettings(), ...patch }
  if (!next.claudeSessionKey) delete next.claudeSessionKey
  writeFileSync(file(), JSON.stringify(next, null, 2))
  return next
}

/** The saved session key, or CLAUDE_SESSION_KEY. */
export const claudeSessionKey = (): string | null => loadSettings().claudeSessionKey || process.env.CLAUDE_SESSION_KEY || null

export function publicSettings(): SettingsDTO {
  const key = claudeSessionKey()
  return { autoScan: loadSettings().autoScan, claudeSessionKey: key ? `…${key.slice(-4)}` : null }
}
