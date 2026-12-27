import { Hono, type MiddlewareHandler } from 'hono'
import { validator } from 'hono/validator'
import { beginStep, endStep, redo, undo, undoState, type UndoResult } from '../lib/undo.ts'
import { bad, obj, str } from '../lib/validate.ts'
import { touchDates } from '../logs/lib/journalFiles.ts'
import { bumpRevision } from '../logs/lib/revision.ts'

// Undo and redo over HTTP (the engine is server/lib/undo.ts).
//
// recordSteps makes one undo step of each change the app's window sends: its requests carry x-undo-scope, the tab
// they came from. Other callers (the MCP server, the capture extension) send no such header and are not recorded.
// The answer carries x-undo (the step's label) when the request changed something, and x-undo-toast when the change
// is one worth an "Undo" button on screen (a delete).

/** Never steps: imports and scans (too big, and not one user action), backups, typing in a day's notes, undo itself. */
const NOT_RECORDED = /\/(import|import-new|scan|backups|capture|undo|redo|day-notes|transfer|drive)(\/|$)/

const NOUNS: [RegExp, string, toast?: boolean][] = [
  [/^\/tasks\/media/, 'attachment', true],
  [/^\/tasks\/[^/]+\/media/, 'attachment'],
  [/^\/tasks/, 'task', true],
  [/^\/progress/, 'progress note', true],
  [/^\/taxonomy\/items/, 'tags'],
  [/^\/taxonomy\/activity/, 'activity tag'],
  [/^\/taxonomy\/rules/, 'rule', true],
  [/^\/taxonomy\/categories/, 'category colour'],
  [/^\/taxonomy/, 'tag'],
  [/^\/events/, 'event', true],
  [/^\/finance\/transactions/, 'transaction', true],
  [/^\/finance\/scheduled\/[^/]+\/paid/, 'payment'],
  [/^\/finance\/scheduled/, 'scheduled payment', true],
  [/^\/finance\/accounts/, 'account', true],
  [/^\/finance\/budgets/, 'budgets'],
  [/^\/imports/, 'import', true],
  [/^\/comms\/messages/, 'message', true],
  [/^\/comms\/identity/, 'names and addresses'],
  [/^\/comms\/contacts/, 'contact', true],
  [/^\/checklists\/marks/, 'tick'],
  [/^\/checklists/, 'checklist', true],
  [/^\/gps\/day\/[^/]+\/trips/, 'block', true],
  [/^\/gps\/day\/[^/]+\/corrections/, 'correction'],
  [/^\/gps\/day\/[^/]+\/split/, 'row split'],
  [/^\/gps\/places\/[^/]+\/merge/, 'merged place'],
  [/^\/gps\/day\/[^/]+\/homebase/, 'homebase'],
  [/^\/gps\/places/, 'place', true],
  [/^\/logs\/boards\/[^/]+\/items\/remove/, 'images', true],
  [/^\/logs\/boards\/[^/]+\/items/, 'images'],
  [/^\/logs\/boards/, 'board', true],
  [/^\/logs\/entries/, 'entry', true],
  [/^\/logs\/bulk-delete/, 'entries', true],
  [/^\/logs\/nodes\/[^/]+\/images/, 'image'],
  [/^\/logs\/nodes/, 'node'],
  [/^\/logs\/images/, 'image', true],
  [/^\/logs\/tags/, 'tags', true],
  [/^\/logs\/projects/, 'project', true],
  [/^\/logs\/categories/, 'category', true],
]
const VERBS: Record<string, string> = { POST: 'Add', PUT: 'Change', PATCH: 'Change', DELETE: 'Delete' }

/** "Delete task", "Change event"… and whether it is worth a toast. `path` is what follows /api. */
export function stepLabel(method: string, path: string): { label: string; toast: boolean } {
  const found = NOUNS.find(([re]) => re.test(path))
  const noun = found?.[1] ?? path.split('/').filter(Boolean)[0] ?? 'change'
  if (/^\/logs\/tags\//.test(path)) return { label: `${path.split('/')[3]![0]!.toUpperCase()}${path.split('/')[3]!.slice(1)} tag`, toast: true }
  if (path === '/logs/projects/assign') return { label: 'Move entries to a project', toast: true }
  if (/^\/logs\/projects\//.test(path)) return { label: `${path.split('/')[3]![0]!.toUpperCase()}${path.split('/')[3]!.slice(1)} project`, toast: true }
  if (path === '/logs/bulk-delete') return { label: 'Delete entries', toast: true }
  if (/^\/gps\/places\/[^/]+\/merge$/.test(path)) return { label: 'Merge places', toast: true }
  if (/^\/gps\/day\/[^/]+\/corrections/.test(path)) return { label: path.endsWith('/remove') ? 'Remove correction' : 'Correct the day', toast: false }
  if (/^\/logs\/boards\/[^/]+\/items\/remove$/.test(path)) return { label: 'Delete images', toast: true }
  if (/^\/logs\/boards\/[^/]+\/items$/.test(path) && method === 'PATCH') return { label: 'Move images', toast: false }
  if (noun === 'tick' || noun === 'homebase' || noun === 'place name' || noun.endsWith(' tag') || noun === 'payment' || path === '/taxonomy/items') return { label: `${noun[0]!.toUpperCase()}${noun.slice(1)}`, toast: false }
  return { label: `${VERBS[method] ?? 'Change'} ${noun}`, toast: method === 'DELETE' && !!found?.[2] }
}

// A request with x-undo-join adds to the step before it when that one carried the same key (a text saved as it is
// typed is one step to undo).
// Requests that overlap (two PATCHes sent together to swap two rows) share the step the first one opened.
let depth = 0

export const recordSteps: MiddlewareHandler = async (c, next) => {
  const scope = c.req.header('x-undo-scope')
  const path = c.req.path.replace(/^\/api/, '')
  if (!scope || !(c.req.method in VERBS) || NOT_RECORDED.test(path)) return next()
  const { label, toast } = stepLabel(c.req.method, path)
  if (depth++ === 0) beginStep(scope.slice(0, 40), label)
  try {
    await next()
  } finally {
    if (--depth === 0) {
      const recorded = endStep(c.req.header('x-undo-join')?.slice(0, 80))
      if (recorded) {
        c.header('x-undo', encodeURIComponent(recorded))
        if (toast) c.header('x-undo-toast', '1')
      }
    }
  }
}

const scopeOf = (v: unknown) => ({ scope: str(obj(v), 'scope') })

function done(r: UndoResult | null, what: string) {
  if (!r) bad(`Nothing to ${what}`)
  // The logs' day files follow, and other windows on the logs (none today) would reload.
  if (r.dates.length) {
    touchDates(...r.dates)
    bumpRevision()
  }
  return { label: r.label }
}

const attempt = (fn: () => UndoResult | null, what: string) => {
  try {
    return done(fn(), what)
  } catch (err) {
    bad((err as Error).message)
  }
}

export const undoRoutes = new Hono()
  .get('/undo/state', (c) => c.json(undoState(c.req.query('scope') ?? '')))
  .post('/undo', validator('json', scopeOf), (c) => c.json(attempt(() => undo(c.req.valid('json').scope), 'undo')))
  .post('/redo', validator('json', scopeOf), (c) => c.json(attempt(() => redo(c.req.valid('json').scope), 'redo')))
