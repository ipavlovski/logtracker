import { Fragment } from 'react'
import { useStore } from '../../state/store.ts'
import { openShortcuts, TAB_TITLES, TABS, uiStore } from '../../state/ui.ts'
import { Modal } from '../Modal/Modal.tsx'
import styles from './Shortcuts.module.css'

// Ctrl+/: the app's keyboard shortcuts. The app ones are handled in App.tsx, the view ones by the desktop app's main
// process (electron/main.ts, viewShortcuts), and the task ones in Tasks.tsx; keep this list in step with them.

type Group = { title: string; keys: [keys: string, what: string][]; desktopOnly?: boolean }

const GROUPS: Group[] = [
  {
    title: 'App',
    keys: [
      ...TABS.slice(1).map((t, i): [string, string] => [`Ctrl+${i + 1}`, TAB_TITLES[t]]),
      ['Ctrl+0', 'Dashboard (the logo)'],
      ['Ctrl+Space', 'To the Dashboard, and back to the tab you were on'],
      ['Ctrl+Z', 'Undo the last change in the open tab'],
      ['Ctrl+Shift+Z  Ctrl+Y', 'Redo'],
      ['Ctrl+,', 'Settings'],
      ['Ctrl+Shift+T', 'Pick a theme'],
      ['Ctrl+Shift+P', 'Command palette: go to a tab, run a command, search everything'],
      ['Ctrl+/', 'This list'],
      ['Esc', 'Close a dialog'],
    ],
  },
  {
    title: 'View',
    desktopOnly: true,
    keys: [
      ['Ctrl+=', 'Zoom in'],
      ['Ctrl+-', 'Zoom out'],
      ['Ctrl+Shift+0', 'Reset zoom'],
      ['F11', 'Full screen'],
      ['Ctrl+R  F5', 'Reload'],
      ['Ctrl+Shift+I  F12', 'Developer tools'],
    ],
  },
  {
    title: 'Images',
    keys: [
      ['Wheel', 'Zoom at the pointer'],
      ['Middle drag  Space+drag', 'Pan'],
      ['Ctrl+V', 'Paste images, gifs and videos onto the board'],
      ['Ctrl+C', 'Copy the selected image to the clipboard'],
      ['Click  Shift+click', 'Select, add to the selection'],
      ['Right-click', 'Arrange, turn, stack, lock, file or delete the selection'],
      ['Ctrl+A', 'Select everything'],
      ['Arrows  Shift+Arrows', 'Nudge the selection'],
      ['F', 'Fit the board, or the selection, in view'],
      ['P', 'Pack the selection'],
      ['G', 'Greyscale'],
      ['Double-click', 'Zoom to an image'],
      ['Del', 'Take the selection off the board'],
    ],
  },
  {
    title: 'Tasks',
    keys: [
      ['Enter', 'Save, and add a task below'],
      ['Tab  Shift+Tab', 'Indent, outdent'],
      ['Backspace', 'Delete an empty task'],
      ['Esc', 'Stop editing'],
    ],
  },
]

export function Shortcuts() {
  const open = useStore(uiStore, (s) => s.shortcuts)
  if (!open) return null
  return (
    <Modal title="Keyboard shortcuts" onClose={() => openShortcuts(false)} className={styles.window}>
      <div className={styles.groups}>
        {GROUPS.filter((g) => !g.desktopOnly || window.desktop).map((g) => (
          <section key={g.title}>
            <h3>{g.title}</h3>
            <dl>
              {g.keys.map(([keys, what]) => (
                <Fragment key={keys + what}>
                  <dt>
                    {keys.split('  ').map((k) => (
                      <kbd key={k}>{k}</kbd>
                    ))}
                  </dt>
                  <dd>{what}</dd>
                </Fragment>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Modal>
  )
}
