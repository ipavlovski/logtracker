import { app, BrowserWindow } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { IS_DEV_CHANNEL } from './channel.ts'
import { defaultDataDir, readConfig, writeConfig } from './config.ts'
import { mergeInto, type MergeSources } from './mergeData.ts'

// The merged app's first start: Logtracker's data (in its userData) and Logcadence's library (a folder of the user's
// choosing, Documents\Logcadence by default) are copied into one data folder, Documents\Logtracker. LogtrackerDev
// does the same from LogtrackerDev and LogcadenceDev. The old folders are left as they were.

/** Where the old apps kept their data, if they did. */
function findSources(): MergeSources {
  const appData = app.getPath('appData')
  const trackerDir = readConfig().dataDir ?? path.join(app.getPath('userData'), 'data')
  const logcadence = IS_DEV_CHANNEL ? 'LogcadenceDev' : 'Logcadence'
  let library: string | undefined
  try {
    library = (JSON.parse(readFileSync(path.join(appData, logcadence, 'config.json'), 'utf8')) as { libraryPath?: string }).libraryPath
  } catch {
    // Logcadence never ran here.
  }
  library ??= path.join(app.getPath('documents'), logcadence)
  return {
    tracker: existsSync(path.join(trackerDir, 'db', 'tracker.db')) ? trackerDir : undefined,
    logs: existsSync(path.join(library, 'db', 'content.db')) ? library : undefined,
  }
}

/** Brings the old apps' data in, once; the data folder to use. */
export async function ensureDataFolder(): Promise<string> {
  const config = readConfig()
  if (config.dataMerged && config.dataDir) return config.dataDir

  const target = defaultDataDir()
  const sources = findSources()
  const progress = sources.tracker || sources.logs ? progressWindow() : undefined
  try {
    const result = await mergeInto(target, sources, (s) => progress?.(`Copying ${s.what}…`))
    console.log(`data folder ${target}: copied ${result.copied.join(', ') || 'nothing'}`)
  } finally {
    progress?.close()
  }
  writeConfig({ dataDir: target, dataMerged: app.getVersion() })
  return target
}

/** A small window saying what is being copied (the logs' assets can take minutes). */
function progressWindow() {
  const w = new BrowserWindow({ width: 460, height: 150, resizable: false, minimizable: false, maximizable: false, frame: false, backgroundColor: '#282c34', show: false })
  const html = `<body style="margin:0;display:grid;place-items:center;height:100vh;font:14px system-ui;color:#abb2bf;background:#282c34">
    <div style="text-align:center"><div style="font-size:16px;color:#d7dae0;margin-bottom:10px">Bringing your Logtracker and Logcadence data together</div>
    <div id="s">Starting…</div></div></body>`
  void w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  w.once('ready-to-show', () => w.show())
  const set = (text: string) => {
    if (!w.isDestroyed()) void w.webContents.executeJavaScript(`document.getElementById('s').textContent = ${JSON.stringify(text)}`).catch(() => {})
  }
  return Object.assign(set, { close: () => !w.isDestroyed() && w.destroy() })
}
