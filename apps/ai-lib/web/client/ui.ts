import { createStore } from './store.ts'

// A toast for errors and confirmations (App renders it).

export const toastStore = createStore<{ id: number; message: string } | null>(null)

let next = 0
export function notify(message: string) {
  const id = ++next
  toastStore.set(() => ({ id, message }))
  setTimeout(() => toastStore.set((t) => (t?.id === id ? null : t)), 5000)
}

/** The settings dialog. */
export const settingsStore = createStore(false)
export const openSettings = () => settingsStore.set(() => true)
export const closeSettings = () => settingsStore.set(() => false)
