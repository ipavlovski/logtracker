import { app, Menu, nativeImage, Tray } from 'electron'
import path from 'node:path'
import { APP_NAME, BUILD_LABEL, IS_DEV_CHANNEL } from './channel.ts'

// The tray icon: the app lives here while its window is closed. Clicking it shows the window; its menu pauses
// activity recording, starts the app with Windows and quits (the only way to actually close it).

export interface TrayActions {
  show(): void
  quit(): void
  paused(): boolean
  setPaused(paused: boolean): void
  launchAtLogin(): boolean
  setLaunchAtLogin(on: boolean): void
}

let tray: Tray | undefined

// LogtrackerDev's has a </> badge. It ships under its own name: electron-builder.dev.yml adds it to the parent's
// extraResources, which still copies tray.png too.
const ICON = IS_DEV_CHANNEL ? 'tray-dev.png' : 'tray.png'
const iconFile = () => (app.isPackaged ? path.join(process.resourcesPath, ICON) : path.join(app.getAppPath(), 'build', ICON))

export function createTray(a: TrayActions) {
  tray = new Tray(nativeImage.createFromPath(iconFile()))
  tray.on('click', a.show)
  tray.on('double-click', a.show)
  const refresh = () => {
    tray!.setToolTip(`${APP_NAME}${BUILD_LABEL ? ` ${BUILD_LABEL}` : ''}${a.paused() ? ' · recording paused' : ''}`)
    tray!.setContextMenu(
      Menu.buildFromTemplate([
        { label: `Open ${APP_NAME}`, click: a.show },
        { type: 'separator' },
        {
          label: 'Pause activity recording',
          type: 'checkbox',
          checked: a.paused(),
          click: (item) => {
            a.setPaused(item.checked)
            refresh()
          },
        },
        {
          label: 'Start with Windows',
          type: 'checkbox',
          checked: a.launchAtLogin(),
          click: (item) => {
            a.setLaunchAtLogin(item.checked)
            refresh()
          },
        },
        { type: 'separator' },
        { label: `Quit ${APP_NAME}`, click: a.quit },
      ]),
    )
  }
  refresh()
  return { refresh }
}

export function destroyTray() {
  tray?.destroy()
  tray = undefined
}
