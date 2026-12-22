import { mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { BoardDTO, BoardItemDTO } from '../../shared/logs/types.ts'

// The Images tab's boards: images uploaded to a board or pulled in from an entry, moved in one step, and undone.
const root = mkdtempSync(path.join(os.tmpdir(), 'logtracker-boards-'))
process.env.LOGTRACKER_DATA_DIR = path.join(root, 'data')
process.env.NODE_ENV = 'test'
let app: typeof import('../app.ts').app

beforeAll(async () => {
  app = (await import('../app.ts')).app
})
afterAll(async () => {
  await (await import('../db/testing.ts')).removeDataDir(root)
})

const SCOPE = { 'x-undo-scope': 'images' }
async function json<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await app.request(`/api/logs${url}`, { method, headers: { ...SCOPE, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const out = await res.json()
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${JSON.stringify(out)}`)
  return out as T
}
async function upload<T>(url: string, fields: Record<string, string>): Promise<T> {
  const form = new FormData()
  form.append('file', new File(['PNGDATA'], 'a.png', { type: 'image/png' }))
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  const res = await app.request(`/api/logs${url}`, { method: 'POST', headers: SCOPE, body: form })
  const out = await res.json()
  if (!res.ok) throw new Error(`POST ${url} → ${res.status} ${JSON.stringify(out)}`)
  return out as T
}
const undo = () => app.request('/api/undo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scope: 'images' }) })

describe('boards', () => {
  it('holds uploaded images and images of entries, moves them in one step, and undoes', async () => {
    const board = await json<BoardDTO>('POST', '/boards', { title: 'Refs' })
    const items = async () => (await json<{ items: BoardItemDTO[] }>('GET', `/boards/${board.id}`)).items

    const a = await upload<BoardItemDTO>(`/boards/${board.id}/items`, { x: '10', y: '20', width: '800', height: '600' })
    expect(a).toMatchObject({ x: 10, y: 20, w: 480, width: 800, height: 600, rotation: 0, z: 1, locked: false })
    expect((await app.request(a.url)).status).toBe(200)

    // An entry's image comes onto the board as the same file.
    const entry = await json<{ id: string; nodes: { id: string }[] }>('POST', '/entries', { date: '2026-12-05', title: 'Shed', nodes: [{ content: 'plans' }] })
    const img = await upload<{ image: { id: string; url: string } }>(`/nodes/${entry.nodes[0]!.id}/images`, { width: '300', height: '300' })
    expect((await json<{ images: { id: string; entryTitle: string }[] }>('GET', '/boards/log-images?q=shed')).images).toMatchObject([{ id: img.image.id, entryTitle: 'Shed' }])
    const pulled = await json<{ items: BoardItemDTO[] }>('POST', `/boards/${board.id}/items/from-logs`, { imageIds: [img.image.id], x: 600, y: 0 })
    expect(pulled.items).toMatchObject([{ url: img.image.url, x: 600, w: 300, z: 2 }])
    expect((await json<{ boards: BoardDTO[] }>('GET', '/boards')).boards).toMatchObject([{ title: 'Refs', count: 2 }])

    // Several moved at once are one step.
    const b = pulled.items[0]!
    await json('PATCH', `/boards/${board.id}/items`, { items: [{ id: a.id, x: 100, rotation: 90 }, { id: b.id, x: 700, flipX: true }] })
    expect((await items()).map((i) => [i.x, i.rotation, i.flipX])).toEqual([[100, 90, false], [700, 0, true]])
    expect(((await (await undo()).json()) as { label: string }).label).toBe('Move images')
    expect((await items()).map((i) => i.x)).toEqual([10, 600])

    await json('POST', `/boards/${board.id}/items/remove`, { ids: [a.id] })
    expect((await items()).map((i) => i.id)).toEqual([b.id])
    await undo()
    expect((await items()).length).toBe(2)

    // A deleted board comes back with what was on it.
    await json('DELETE', `/boards/${board.id}`)
    expect((await json<{ boards: BoardDTO[] }>('GET', '/boards')).boards).toEqual([])
    await undo()
    expect((await items()).length).toBe(2)
    await expect(json('PATCH', `/boards/${board.id}/items`, { items: [{ id: a.id, w: 0 }] })).rejects.toThrow('400')
  })
})
