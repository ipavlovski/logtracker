import { useEffect } from 'react'
import { useStore } from '../client/store.ts'
import { toastStore } from '../client/ui.ts'
import { syncUrl } from '../client/youtube.ts'
import { TagOpDialog } from './TagOp/TagOpDialog.tsx'
import { Youtube } from './Youtube/Youtube.tsx'
import styles from './App.module.css'

/** The whole page: the catalog in a scroller of its own (the listing keeps its place by it), the tag dialog, the toast. */
export function App() {
  useEffect(syncUrl, [])
  return (
    <>
      <main className={styles.scroller}>
        <Youtube />
      </main>
      <TagOpDialog />
      <Toast />
    </>
  )
}

function Toast() {
  const toast = useStore(toastStore, (t) => t)
  if (!toast) return null
  return (
    <div className={styles.toast} role="status">
      {toast.message}
    </div>
  )
}
