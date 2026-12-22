import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { between, newId } from '../../../../shared/id.ts'
import { withoutCategory } from '../../../../shared/logs/tags.ts'
import type { EntryDTO, NodeDTO, UpdateEntryBody, UpdateNodeBody } from '../../../../shared/logs/types.ts'
import { api, unwrap } from '../../api.ts'
import { emitChange, useRevision } from '../../state/bus.ts'
import { notify } from '../../state/ui.ts'
import { uploadForm } from '../../thumbs.ts'

export interface DayActions {
  /** `join`: saves under one key, one after another, undo as one (text saved while it is typed). */
  updateEntry(id: string, patch: UpdateEntryBody, join?: string): void
  deleteEntry(id: string): void
  /** No-op when nothing changes. */
  updateNode(id: string, patch: UpdateNodeBody, join?: string): void
  /** Inserts after `afterId` (null = first) and returns the new node's id. */
  insertNode(entryId: string, afterId: string | null, content: string): string
  deleteNode(id: string): void
  uploadImages(nodeId: string, files: File[]): void
  deleteImage(nodeId: string, imageId: string): void
  /** New gallery order; the first image is the thumbnail. */
  reorderImages(nodeId: string, ids: string[]): void
}

/**
 * A journal day held in memory. Node and entry edits apply locally at once and are pushed
 * to the server in the background; ids are generated client-side so optimistic inserts
 * never need reconciling. Refetches only on changes made elsewhere (other panes/tabs).
 */
export function useDay(date: string) {
  const origin = useId()
  const rev = useRevision(origin)
  const [tick, setTick] = useState(0)
  const [entries, setEntries] = useState<EntryDTO[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Source of truth between renders, so back-to-back actions (split, then insert) see each other.
  const ref = useRef<EntryDTO[] | null>(null)
  // Edits made here since the day was last asked for, and saves of them still on their way. A copy of the day that
  // was asked for before an edit, or arrives before its save has landed, does not have it: it is not shown (the edit
  // would vanish from the screen), and the day is asked for again once the saves are in.
  const edits = useRef(0)
  const saving = useRef(0)
  const stale = useRef(false)
  /** The day `ref` holds. */
  const held = useRef<string | null>(null)

  useEffect(() => {
    const ctrl = new AbortController()
    const asked = edits.current
    unwrap(api.journal[':date'].$get({ param: { date } }, { init: { signal: ctrl.signal } })).then(
      (d) => {
        // (Another day than the one held is always taken: the edits were to the other one.)
        if (held.current === date && (edits.current !== asked || saving.current > 0)) {
          if (saving.current > 0) stale.current = true
          else setTick((t) => t + 1)
          return
        }
        held.current = date
        ref.current = d.entries
        setEntries(ref.current)
        setError(null)
      },
      (err: Error) => !ctrl.signal.aborted && setError(err.message),
    )
    return () => ctrl.abort()
  }, [date, rev, tick])

  const actions = useMemo<DayActions>(() => {
    const mutate = (fn: (es: EntryDTO[]) => EntryDTO[]) => {
      if (!ref.current) return
      edits.current++
      ref.current = fn(ref.current)
      setEntries(ref.current)
    }
    const mapNode = (id: string, fn: (n: NodeDTO) => NodeDTO) =>
      mutate((es) => es.map((e) => (e.nodes.some((n) => n.id === id) ? { ...e, nodes: e.nodes.map((n) => (n.id === id ? fn(n) : n)) } : e)))
    const findNode = (id: string) => ref.current?.flatMap((e) => e.nodes).find((n) => n.id === id)
    const joined = (join?: string) => (join ? { headers: { 'x-undo-join': join } } : undefined)
    const send = (p: Promise<unknown>) => {
      saving.current++
      const settled = (failed: boolean) => {
        saving.current--
        // Resync with the server after a failure, or when a copy of the day was held back meanwhile.
        if (saving.current === 0 && (failed || stale.current)) {
          stale.current = false
          setTick((t) => t + 1)
        }
      }
      p.then(
        () => {
          emitChange(origin)
          settled(false)
        },
        (err: Error) => {
          notify(err.message)
          settled(true)
        },
      )
    }

    return {
      updateEntry(id, patch, join) {
        // As the server stores them: the tags without the category (a tag naming it goes when it's picked).
        mutate((es) => es.map((e) => (e.id === id ? { ...e, ...patch, tags: withoutCategory(patch.tags ?? e.tags, patch.category !== undefined ? patch.category : e.category) } : e)))
        send(unwrap(api.entries[':id'].$patch({ param: { id }, json: patch }, joined(join))))
      },
      deleteEntry(id) {
        mutate((es) => es.filter((e) => e.id !== id))
        send(unwrap(api.entries[':id'].$delete({ param: { id } })))
      },
      updateNode(id, patch, join) {
        const cur = findNode(id)
        if (!cur || Object.entries(patch).every(([k, v]) => cur[k as keyof NodeDTO] === v)) return
        mapNode(id, (n) => ({ ...n, ...patch }))
        send(unwrap(api.nodes[':id'].$patch({ param: { id }, json: patch }, joined(join))))
      },
      insertNode(entryId, afterId, content) {
        const e = ref.current?.find((x) => x.id === entryId)
        if (!e) return ''
        const i = afterId ? e.nodes.findIndex((n) => n.id === afterId) : -1
        const now = Date.now()
        const node: NodeDTO = {
          id: newId(),
          entryId,
          content,
          position: between(e.nodes[i]?.position, e.nodes[i + 1]?.position),
          archived: false,
          activeImageId: null,
          images: [],
          createdAt: now,
          updatedAt: now,
        }
        mutate((es) => es.map((x) => (x.id === entryId ? { ...x, nodes: [...x.nodes.slice(0, i + 1), node, ...x.nodes.slice(i + 1)] } : x)))
        send(unwrap(api.nodes.$post({ json: { id: node.id, entryId, content, position: node.position } })))
        return node.id
      },
      deleteNode(id) {
        mutate((es) => es.map((e) => ({ ...e, nodes: e.nodes.filter((n) => n.id !== id) })))
        send(unwrap(api.nodes[':id'].$delete({ param: { id } })))
      },
      uploadImages(nodeId, files) {
        void (async () => {
          for (const file of files) {
            try {
              // The form's optional fields (a thumbnail, the size) are left out when unknown.
              const form = (await uploadForm(file)) as Parameters<(typeof api.nodes)[':id']['images']['$post']>[0]['form']
              const r = await unwrap(api.nodes[':id'].images.$post({ param: { id: nodeId }, form }))
              mapNode(nodeId, (n) => ({ ...n, images: [...n.images, r.image], activeImageId: r.activeImageId }))
              emitChange(origin)
            } catch (err) {
              notify((err as Error).message)
            }
          }
        })()
      },
      deleteImage(nodeId, imageId) {
        mapNode(nodeId, (n) => {
          const images = n.images.filter((i) => i.id !== imageId)
          return { ...n, images, activeImageId: n.activeImageId === imageId ? (images[0]?.id ?? null) : n.activeImageId }
        })
        send(unwrap(api.images[':id'].$delete({ param: { id: imageId } })))
      },
      reorderImages(nodeId, ids) {
        mapNode(nodeId, (n) => ({ ...n, images: ids.map((id) => n.images.find((i) => i.id === id)!).filter(Boolean) }))
        send(unwrap(api.nodes[':id'].images.order.$post({ param: { id: nodeId }, json: { ids } })))
      },
    }
  }, [origin])

  return { entries, error, actions }
}
