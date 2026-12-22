// Bumped by every change made from outside the app's window (a page captured by the extension, a day's notes written
// by the MCP server or an import), so the open app notices and reloads; its own edits reload it already.
let changes = 0
const started = Date.now()

export const revision = () => `${started}.${changes}`

export function bumpRevision() {
  changes++
}
