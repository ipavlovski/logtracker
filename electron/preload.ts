import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { DesktopApi, TransferProgress, UpdateStatus } from '../shared/desktop.ts'

// Sandboxed preload: the page gets window.desktop and nothing else from Electron or Node.

function subscribe<T>(channel: string, cb: (v: T) => void) {
  const listener = (_e: IpcRendererEvent, v: T) => cb(v)
  ipcRenderer.on(channel, listener)
  return () => void ipcRenderer.off(channel, listener)
}

const api: DesktopApi = {
  platform: process.platform,
  appInfo: () => ipcRenderer.invoke('app-info'),
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  installRelease: (tag) => ipcRenderer.invoke('install-release', tag),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  onUpdate: (cb) => subscribe<UpdateStatus>('update-status', cb),
  trayPrefs: () => ipcRenderer.invoke('tray-prefs'),
  setTrayPrefs: (prefs) => ipcRenderer.invoke('set-tray-prefs', prefs),
  showDataFolder: (sub) => ipcRenderer.invoke('show-data-folder', sub),
  restart: () => ipcRenderer.invoke('restart'),
  showLogFile: () => ipcRenderer.invoke('show-log-file'),
  connectClaude: () => ipcRenderer.invoke('claude-connect'),
  disconnectClaude: () => ipcRenderer.invoke('claude-disconnect'),
  setTitleBar: (colors) => ipcRenderer.invoke('set-title-bar', colors),
  exportData: (opts) => ipcRenderer.invoke('export-data', opts),
  importLogs: () => ipcRenderer.invoke('import-logs'),
  onProgress: (cb) => subscribe<TransferProgress>('transfer-progress', cb),
  clipboardFile: () => ipcRenderer.invoke('clipboard-file'),
}

contextBridge.exposeInMainWorld('desktop', api)
