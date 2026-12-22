import { app } from 'electron'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { APP_NAME } from './channel.ts'

// The desktop app's own settings (userData/config.json).

interface Config {
  /** The data folder (server/db/paths.ts); defaults to Documents/<app name>. */
  dataDir?: string
  /** Set (to the app version) once the merged apps' data has been brought in (electron/firstRun.ts). */
  dataMerged?: string
  /** Activity recording paused from the tray. */
  recordingPaused?: boolean
  /** Where the window was, to open it there again (main.ts). */
  window?: { x: number; y: number; width: number; height: number; maximized: boolean }
  /** The theme's colours for the window frame, as the page last reported them (main.ts opens the window in them). */
  titleBar?: { color: string; symbolColor: string; background?: string }
  /** The version that last ran, to notice an update (main.ts clears the web cache then). */
  lastVersion?: string
}

const file = () => path.join(app.getPath('userData'), 'config.json')

export function readConfig(): Config {
  try {
    return JSON.parse(readFileSync(file(), 'utf8')) as Config
  } catch {
    return {}
  }
}

/** Updates the given settings, keeping the others. */
export function writeConfig(c: Config) {
  mkdirSync(path.dirname(file()), { recursive: true })
  writeFileSync(file(), JSON.stringify({ ...readConfig(), ...c }, null, 2))
}

export const defaultDataDir = () => path.join(app.getPath('documents'), APP_NAME)

export const dataDir = () => readConfig().dataDir ?? defaultDataDir()
