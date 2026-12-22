import { emitChange } from '../../state/bus.ts'
import { api, unwrap } from '../api.ts'

// The app's one change bus (src/state/bus.ts), plus the watch for changes made outside the app.
export { emitChange, useRevision } from '../../state/bus.ts'

const POLL_MS = 3000

/**
 * Changes made outside the app (a page captured with the browser extension) bump the server's revision: checked
 * every few seconds while the window is visible, and when it gets focus. A new one is a change.
 */
export function watchServerChanges() {
  let last: string | undefined
  const check = () => {
    if (document.visibilityState !== 'visible') return
    unwrap(api.revision.$get()).then(({ revision }) => {
      if (last !== undefined && revision !== last) emitChange('server')
      last = revision
    }, () => {})
  }
  check()
  setInterval(check, POLL_MS)
  window.addEventListener('focus', check)
}
