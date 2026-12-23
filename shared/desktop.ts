// The desktop app's bridge (electron/preload.ts → window.desktop). Only the Electron build has it: the page
// served by `pnpm dev` feature-detects it, so nothing outside electron/ depends on Electron.

export type UpdateStatus =
  | { state: 'checking' | 'none' }
  | { state: 'available' | 'ready'; version: string }
  | { state: 'downloading'; percent: number }
  | { state: 'error'; message: string }

/** Progress of a logs export or import (tables first, then asset files). */
export interface TransferProgress {
  phase: 'tables' | 'assets'
  done: number
  total: number
}

export interface ActionResult {
  ok: boolean
  /** Set when the user cancelled a dialog. */
  cancelled?: boolean
  error?: string
}

/** A file copied to the clipboard as a file (Explorer, ShareX), for pastes where the page sees none. */
export interface ClipboardFile {
  name: string
  type: string
  data: Uint8Array
}

export interface AppInfo {
  /** Semver: 0.5.0, 0.5.1-dev.3 (the dev build 0.5.0.3), 0.5.1-preview.3 (LogtrackerDev). */
  version: string
  /** "dev" is LogtrackerDev, which is updated by pnpm preview rather than from GitHub. */
  channel: 'release' | 'dev'
  /** The data folder: every database, the logs' journals and assets, the GPS files. */
  dataDir: string
}

/** The tray app's own settings (electron/config.ts). */
export interface TrayPrefs {
  /** Started with Windows, hidden in the tray. */
  launchAtLogin: boolean
  /** Activity recording paused from the tray menu. */
  recordingPaused: boolean
}

/** The window buttons Windows draws over the page's top bar. */
export interface TitleBarColors {
  color: string
  symbolColor: string
  /** The page's own background: the window's colour before the page has loaded. */
  background?: string
}

export interface DesktopApi {
  platform: string
  appInfo(): Promise<AppInfo>
  checkForUpdates(): Promise<void>
  /** Downloads one release (by tag, e.g. a dev build) as the next update; progress comes through onUpdate. */
  installRelease(tag: string): Promise<void>
  /** Restarts into a downloaded update. */
  installUpdate(): Promise<void>
  onUpdate(cb: (s: UpdateStatus) => void): () => void
  trayPrefs(): Promise<TrayPrefs>
  setTrayPrefs(prefs: Partial<TrayPrefs>): Promise<TrayPrefs>
  /** Shows the data folder in Explorer, or its backups folder. */
  showDataFolder(sub?: 'backups' | 'themes'): Promise<void>
  /** Quits and starts the app again (a restored backup moves in at start). */
  restart(): Promise<void>
  /** Shows the app's log file in Explorer. */
  showLogFile(): Promise<void>
  /** Opens claude.ai's sign-in for live chat sync; true once signed in, false if the window was closed first. */
  connectClaude(): Promise<boolean>
  /** Signs the app out of claude.ai. */
  disconnectClaude(): Promise<void>
  /** Recolours the window buttons to the theme. */
  setTitleBar(colors: TitleBarColors): Promise<void>

  // Logs
  /** Writes a logs export zip to a file picked in a save dialog. */
  exportData(opts?: { assets?: boolean }): Promise<ActionResult>
  /** Picks a logs export zip and imports it, when the logs are empty; the app restarts into it. */
  importLogs(): Promise<ActionResult>
  onProgress(cb: (p: TransferProgress) => void): () => void
  /** The image or video file on the clipboard as a file; null when there is none. */
  clipboardFile(): Promise<ClipboardFile | null>
}

declare global {
  interface Window {
    desktop?: DesktopApi
  }
}
