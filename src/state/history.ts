import { api, undoHooks, unwrap } from '../api.ts'
import { emitChange } from './bus.ts'
import { createStore, useStore } from './store.ts'
import { inform, notify, prefsStore } from './ui.ts'

// Undo and redo, app-wide. The server keeps the steps (server/lib/undo.ts): every change this window sends is one
// step on the stack of the tab it came from. Here: the keys, the toasts, and telling every view to read again.

/** Goes up after each undo and redo; useFetch reads it, so every list on screen is fetched again. */
const historyTick = createStore(0)
export const useHistoryTick = () => useStore(historyTick, (n) => n)

const scope = () => prefsStore.get().tab

undoHooks.scope = scope
// A delete says so, with the way back: that is what the "are you sure?" dialogs were for.
undoHooks.onStep = (label, toast) => {
  if (toast) inform(past(label), { label: 'Undo', run: () => void undo() })
}

/** "Delete task" → "Task deleted". */
function past(label: string): string {
  const [verb, ...rest] = label.split(' ')
  const done: Record<string, string> = { Delete: 'deleted', Merge: 'merged', Rename: 'renamed' }
  if (!verb || !rest.length || !done[verb]) return label
  const noun = rest.join(' ')
  return `${noun[0]!.toUpperCase()}${noun.slice(1)} ${done[verb]}`
}

function refresh() {
  historyTick.set((n) => n + 1)
  emitChange('history')
}

let busy = false

async function step(kind: 'undo' | 'redo') {
  if (busy) return
  busy = true
  try {
    const { label } = await unwrap(api[kind].$post({ json: { scope: scope() } }))
    refresh()
    if (kind === 'undo') inform(`Undone: ${label}`, { label: 'Redo', run: () => void redo() })
    else inform(`Redone: ${label}`, { label: 'Undo', run: () => void undo() })
  } catch (err) {
    const message = (err as Error).message
    // Nothing on the stack is news, not a failure.
    if (/^Nothing to/.test(message)) inform(`${message} in this tab`)
    else {
      notify(message)
      refresh()
    }
  } finally {
    busy = false
  }
}

export const undo = () => step('undo')
export const redo = () => step('redo')

/** Whether a key press belongs to a text field, which has its own undo history. */
export function inTextField(target: EventTarget | null): boolean {
  const el = target instanceof HTMLElement ? target : null
  if (!el) return false
  if (el.isContentEditable || el.closest('.cm-editor')) return true
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true
  return el instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'range', 'color', 'file'].includes(el.type)
}
