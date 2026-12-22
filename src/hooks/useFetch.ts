import { useEffect, useRef, useState } from 'react'
import { useHistoryTick } from '../state/history.ts'
import { useTabActive } from '../state/tabActive.ts'

interface FetchState<T> {
  data: T | undefined
  error: Error | undefined
  loading: boolean
}

/** Runs `fn` whenever `key` changes, and after an undo or redo; aborts stale requests and keeps previous data while loading. */
export function useFetch<T>(key: string | null, fn: (signal: AbortSignal) => Promise<T>): FetchState<T> {
  const [state, setState] = useState<FetchState<T>>({ data: undefined, error: undefined, loading: key != null })
  const history = useHistoryTick()

  useEffect(() => {
    if (key == null) return
    const ctrl = new AbortController()
    setState((s) => ({ ...s, loading: true, error: undefined }))
    fn(ctrl.signal).then(
      (data) => !ctrl.signal.aborted && setState({ data, error: undefined, loading: false }),
      (error) => !ctrl.signal.aborted && setState((s) => ({ ...s, error, loading: false })),
    )
    return () => ctrl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, history])

  return state
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

/** Re-renders every `ms` while the page is visible and its tab is the open one, and once when the tab is opened again. */
export function useTicker(ms: number): number {
  const [n, setN] = useState(0)
  const active = useTabActive()
  const wasHidden = useRef(false)
  useEffect(() => {
    if (!active) {
      wasHidden.current = true
      return
    }
    // Back in view: whatever changed meanwhile shows right away.
    if (wasHidden.current) setN((x) => x + 1)
    wasHidden.current = false
    const t = setInterval(() => document.visibilityState === 'visible' && setN((x) => x + 1), ms)
    return () => clearInterval(t)
  }, [ms, active])
  return n
}
