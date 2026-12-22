import { app, BrowserWindow, ipcMain, Menu, powerMonitor, safeStorage, session, shell, dialog, type WebContents } from 'electron'
import path from 'node:path'
import type { AppInfo, TitleBarColors, TransferProgress, TrayPrefs, UpdateStatus } from '../shared/desktop.ts'
import type { RunningServer } from '../server/start.ts'
import { APP_NAME, BUILD_LABEL, IS_DEV_CHANNEL, PORT } from './channel.ts'
import { claudeWebClient, connectClaude, disconnectClaude, relayForAiLib } from './claudeWeb.ts'
import { dataDir, readConfig, writeConfig } from './config.ts'
import { ensureDataFolder } from './firstRun.ts'
import { logFile, startLogFile } from './logFile.ts'
import { adoptImportedLogs, clipboardFile, exportLogs, importLogs } from './logs/transfer.ts'
import { createTray, destroyTray } from './tray.ts'
import { checkForUpdates, initUpdater, installRelease, installUpdate, updateStatus } from './updater.ts'

// The desktop app, meant to run in the background: it runs the API server in this process (server/start.ts) on
// 127.0.0.1:PORT (3012, or 3013 for LogtrackerDev, see channel.ts), records activity, and lives in the tray. Closing
// the window hides it; Quit in the tray menu (or an update, or Windows shutting down) is what ends the app.

// LogtrackerDev keeps its settings (and so its data folder and single-instance lock) apart from the released app's.
if (IS_DEV_CHANNEL) {
  app.setName(APP_NAME)
  app.setPath('userData', path.join(app.getPath('appData'), APP_NAME))
}
// Read by the server when it loads (Google Drive's redirect URI).
process.env.PORT = String(PORT)
// Set by `pnpm dev:electron`: the renderer comes from Vite (hot reload), which proxies the API to PORT.
const DEV_URL = process.env.ELECTRON_DEV_URL
const APP_URL = DEV_URL ?? `http://127.0.0.1:${PORT}`
const RESOURCES = app.isPackaged ? process.resourcesPath : app.getAppPath()
// Read lazily by server/db/open.ts.
process.env.LOGTRACKER_MIGRATIONS_DIR = app.isPackaged ? path.join(RESOURCES, 'migrations') : path.join(RESOURCES, 'server/db/migrations')
// The bundled ffmpeg (scripts/fetch-ffmpeg.ts), which turns gifs pasted into the logs into mp4s (server/logs/lib/media.ts);
// unpackaged, the one on PATH.
if (app.isPackaged) process.env.LOGTRACKER_FFMPEG = path.join(RESOURCES, 'ffmpeg', 'ffmpeg.exe')
// Started with Windows: stay in the tray.
const START_HIDDEN = process.argv.includes('--hidden')
// Matches --topbar-h in src/styles/global.css.
const TITLE_BAR_HEIGHT = 40

let server: RunningServer | undefined
let win: BrowserWindow | undefined
let quitting = false

if (!app.requestSingleInstanceLock()) app.quit()
else {
  // Launching it again (Start menu, a second click) brings the window back.
  app.on('second-instance', () => showWindow())
  // Anything that goes wrong while starting (a migration, the port, the data folder) ends in one error box.
  app.whenReady().then(main).catch(fatal)
}

async function main() {
  startLogFile()
  registerIpc()
  // The first start of the merged app copies Logtracker's and Logcadence's data into one folder.
  process.env.LOGTRACKER_DATA_DIR ??= await ensureDataFolder()
  // A logs import (Settings) finished before the restart: it moves in before the databases open.
  adoptImportedLogs(process.env.LOGTRACKER_DATA_DIR)

  // Imported only now: the server opens the database when it loads.
  const { startServer } = await import('../server/start.ts')
  try {
    server = await startServer({
      port: PORT,
      staticDir: DEV_URL ? undefined : path.join(RESOURCES, 'dist'),
      idleSeconds: () => powerMonitor.getSystemIdleTime(),
      claudeWeb: claudeWebClient,
      secrets: safeStorage.isEncryptionAvailable()
        ? { encrypt: (s) => safeStorage.encryptString(s).toString('base64'), decrypt: (s) => safeStorage.decryptString(Buffer.from(s, 'base64')) }
        : undefined,
    })
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE')
      return fatal(new Error(`Port ${PORT} is in use. Is the app (or the dev server from \`pnpm dev\`) already running?`))
    throw err
  }
  if (readConfig().recordingPaused) server.activity?.stop()
  watchPower()
  relayForAiLib()

  Menu.setApplicationMenu(null)
  createTray({
    show: showWindow,
    quit: () => app.quit(),
    paused: () => !!readConfig().recordingPaused,
    setPaused,
    launchAtLogin: () => app.getLoginItemSettings().openAtLogin,
    setLaunchAtLogin,
  })
  await clearCacheAfterUpdate()
  if (!START_HIDDEN) showWindow()
  if (!IS_DEV_CHANNEL) initUpdater((s) => send('update-status', s))
}

/** A new version's first start drops the web cache, so the window can't keep showing the previous version's page. */
async function clearCacheAfterUpdate() {
  if (readConfig().lastVersion === app.getVersion()) return
  await session.defaultSession.clearCache()
  writeConfig({ lastVersion: app.getVersion() })
}

function showWindow() {
  if (win) {
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    return
  }
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    show: false,
    backgroundColor: '#282c34',
    title: APP_NAME,
    // The page's top bar is the title bar: Windows draws only its min/max/close buttons over it (the page
    // recolours them to the theme through set-title-bar).
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#191c21', symbolColor: '#7f848e', height: TITLE_BAR_HEIGHT },
    webPreferences: { preload: path.join(import.meta.dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  if (IS_DEV_CHANNEL) {
    win.on('page-title-updated', (e) => e.preventDefault())
    win.setTitle(`${APP_NAME} ${BUILD_LABEL}`)
  }
  win.once('ready-to-show', () => win?.show())
  // Closing hides it to the tray; the app keeps recording.
  win.on('close', (e) => {
    if (quitting) return
    e.preventDefault()
    win?.hide()
  })
  win.on('closed', () => (win = undefined))
  guardNavigation(win.webContents)
  viewShortcuts(win.webContents)
  win.webContents.on('did-finish-load', () => send('update-status', updateStatus()))
  // Vite may still be starting in dev.
  if (DEV_URL) win.webContents.on('did-fail-load', () => setTimeout(() => win?.loadURL(APP_URL), 500))
  void win.loadURL(APP_URL)
}

/** The app's own pages only; web links (ai.localhost, yt.localhost too) and links into other apps (Claude Desktop's
 *  claude://, antigravity://) open outside. */
function guardNavigation(wc: WebContents) {
  const allowed = (url: string) => {
    const u = new URL(url)
    return u.origin === new URL(APP_URL).origin || u.origin === `http://127.0.0.1:${PORT}`
  }
  const external = (url: string) => /^(https?|claude|antigravity):/.test(url) && void shell.openExternal(url)
  wc.on('will-navigate', (e, url) => {
    if (!allowed(url)) e.preventDefault(), external(url)
  })
  wc.setWindowOpenHandler(({ url }) => {
    external(url)
    return { action: 'deny' }
  })
}

/** No menu bar (the page's top bar is the title bar): the view shortcuts are handled here instead. Ctrl+0 is the
 *  page's (its tenth tab), so resetting the zoom is Ctrl+Shift+0. The page's Ctrl+/ list shows these too. */
function viewShortcuts(wc: WebContents) {
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || input.alt || input.meta) return
    const ctrl = input.control
    const zoom = (step: number) => wc.setZoomLevel(step ? Math.max(-3, Math.min(3, wc.getZoomLevel() + step)) : 0)
    let act: (() => void) | undefined
    if ((ctrl && !input.shift && input.code === 'KeyR') || (!ctrl && input.key === 'F5')) act = () => wc.reload()
    else if ((ctrl && input.shift && input.code === 'KeyI') || (!ctrl && input.key === 'F12')) act = () => wc.toggleDevTools()
    else if (ctrl && (input.code === 'Equal' || input.code === 'NumpadAdd')) act = () => zoom(0.5)
    else if (ctrl && (input.code === 'Minus' || input.code === 'NumpadSubtract')) act = () => zoom(-0.5)
    else if (ctrl && input.shift && input.code === 'Digit0') act = () => zoom(0)
    else if (!ctrl && !input.shift && input.key === 'F11') act = () => win?.setFullScreen(!win.isFullScreen())
    if (!act) return
    e.preventDefault()
    act()
  })
}

// ── tray settings ───────────────────────────────────────────────────────────

function setPaused(paused: boolean) {
  writeConfig({ recordingPaused: paused })
  if (paused) server?.activity?.stop()
  else server?.activity?.start()
}

function setLaunchAtLogin(on: boolean) {
  // Unpackaged (pnpm dev:electron) there is no installed exe to start.
  if (!app.isPackaged) return
  app.setLoginItemSettings({ openAtLogin: on, args: ['--hidden'] })
}

const trayPrefs = (): TrayPrefs => ({ launchAtLogin: app.getLoginItemSettings().openAtLogin, recordingPaused: !!readConfig().recordingPaused })

/** Screen locks and sleep end the open activity spans; while locked, input doesn't count. */
function watchPower() {
  powerMonitor.on('lock-screen', () => server?.activity?.setLocked(true))
  powerMonitor.on('unlock-screen', () => server?.activity?.setLocked(false))
  powerMonitor.on('suspend', () => server?.activity?.close())
}

// ── plumbing ────────────────────────────────────────────────────────────────

function registerIpc() {
  ipcMain.handle('app-info', (): AppInfo => ({ version: app.getVersion(), channel: IS_DEV_CHANNEL ? 'dev' : 'release', dataDir: process.env.LOGTRACKER_DATA_DIR ?? dataDir() }))
  ipcMain.handle('check-for-updates', () => checkForUpdates())
  ipcMain.handle('install-release', (_e, tag: string) => installRelease(tag))
  ipcMain.handle('install-update', async () => {
    quitting = true
    await stopServer()
    installUpdate()
  })
  ipcMain.handle('tray-prefs', () => trayPrefs())
  ipcMain.handle('set-tray-prefs', (_e, p: Partial<TrayPrefs>) => {
    if (p.recordingPaused !== undefined) setPaused(p.recordingPaused)
    if (p.launchAtLogin !== undefined) setLaunchAtLogin(p.launchAtLogin)
    return trayPrefs()
  })
  ipcMain.handle('show-data-folder', (_e, sub?: string) => {
    const root = process.env.LOGTRACKER_DATA_DIR ?? dataDir()
    void shell.openPath(sub === 'backups' ? path.join(root, 'backups') : root)
  })
  // before-quit stops the server (and closes the databases) first.
  ipcMain.handle('restart', () => {
    app.relaunch()
    app.quit()
  })
  ipcMain.handle('show-log-file', () => void shell.showItemInFolder(logFile()))
  ipcMain.handle('claude-connect', () => connectClaude(win))
  ipcMain.handle('claude-disconnect', () => disconnectClaude())
  ipcMain.handle('set-title-bar', (_e, c: TitleBarColors) => {
    if (win && !win.isDestroyed()) win.setTitleBarOverlay({ color: c.color, symbolColor: c.symbolColor, height: TITLE_BAR_HEIGHT })
  })
  // Logs
  ipcMain.handle('export-data', (_e, opts?: { assets?: boolean }) => exportLogs(win, opts))
  ipcMain.handle('import-logs', async () => {
    const r = await importLogs(win, process.env.LOGTRACKER_DATA_DIR ?? dataDir())
    if (r.ok) {
      // before-quit stops the server; the next start moves the import in (adoptImportedLogs).
      app.relaunch()
      app.quit()
    }
    return r
  })
  ipcMain.handle('clipboard-file', () => clipboardFile())
}

function send(channel: string, value: UpdateStatus | TransferProgress) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, value)
}

async function stopServer() {
  const s = server
  server = undefined
  await s?.stop()
}

// Close the activity spans and the database before quitting.
app.on('before-quit', (e) => {
  quitting = true
  if (!server) return destroyTray()
  e.preventDefault()
  void stopServer().finally(() => app.quit())
})
// The window closing (it's hidden, not closed, unless quitting) never ends the app: it lives in the tray.
app.on('window-all-closed', () => {})

function fatal(err: Error) {
  console.error(err)
  dialog.showErrorBox(APP_NAME, err.message)
  app.exit(1)
}
