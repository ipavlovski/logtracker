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
    // Sent from an entry without a place: beside what is on the board. A board carries tags.
    const sent = await json<{ items: BoardItemDTO[] }>('POST', `/boards/${board.id}/items/from-logs`, { imageIds: [img.image.id] })
    const others = (await items()).filter((i) => i.id !== sent.items[0]!.id)
    expect(sent.items[0]!.x).toBe(Math.max(...others.map((i) => i.x + i.w)) + 32)
    await json('POST', `/boards/${board.id}/items/remove`, { ids: [sent.items[0]!.id] })
    await expect(json('GET', '/boards/fetch?url=file:///etc/passwd')).rejects.toThrow(/http/)
    await expect(json('GET', '/boards/fetch?url=nope')).rejects.toThrow(/address/)

    await json('DELETE', `/boards/${board.id}`)
    expect((await json<{ boards: BoardDTO[] }>('GET', '/boards')).boards).toEqual([])
    await undo()
    expect((await items()).length).toBe(2)
    await expect(json('PATCH', `/boards/${board.id}/items`, { items: [{ id: a.id, w: 0 }] })).rejects.toThrow('400')
  })

  it('files images as an entry in one step, and says where they are', async () => {
    const board = await json<BoardDTO>('POST', '/boards', { title: 'File' })
    const items = async () => (await json<{ items: BoardItemDTO[] }>('GET', `/boards/${board.id}`)).items
    const before = Date.now()
    const a = await upload<BoardItemDTO>(`/boards/${board.id}/items`, { x: '0', y: '0', width: '80', height: '60' })
    const b = await upload<BoardItemDTO>(`/boards/${board.id}/items`, { x: '500', y: '0' })
    expect(a.addedAt).toBeGreaterThanOrEqual(before)
    expect(a.filed).toBeNull()

    type Entry = { id: string; title: string; tags: string[]; nodes: { content: string; activeImageId: string; images: { id: string; url: string }[] }[] }
    const entriesOn = async () => (await json<{ entries: Entry[] }>('GET', '/entries?date=2026-12-07')).entries
    const made = await json<{ entryId: string; date: string }>('POST', `/boards/${board.id}/items/file`, { ids: [b.id, a.id], date: '2026-12-07', title: 'Refs', tags: ['bim'], content: 'looks' })
    const [entry] = await entriesOn()
    expect(entry).toMatchObject({ id: made.entryId, title: 'Refs', tags: ['bim'], nodes: [{ content: 'looks', images: [{ url: a.url }, { url: b.url }] }] })
    expect(entry!.nodes[0]!.activeImageId).toBe(entry!.nodes[0]!.images[0]!.id)
    expect((await items()).map((i) => i.filed)).toEqual([made, made])

    // One undo takes the entry back.
    expect(((await (await undo()).json()) as { label: string }).label).toBe('File images')
    expect(await entriesOn()).toEqual([])
    expect((await items()).map((i) => i.filed)).toEqual([null, null])

    // Off the board as they are filed; an entry deleted later leaves the image to file again.
    await json('POST', `/boards/${board.id}/items/file`, { ids: [a.id], date: '2026-12-07', remove: true })
    expect((await items()).map((i) => i.id)).toEqual([b.id])
    const again = await json<{ entryId: string }>('POST', `/boards/${board.id}/items/file`, { ids: [b.id], date: '2026-12-07' })
    await json('DELETE', `/entries/${again.entryId}`)
    expect((await items())[0]!.filed).toBeNull()
    await expect(json('POST', `/boards/${board.id}/items/file`, { ids: ['nope'], date: '2026-12-07' })).rejects.toThrow('400')
    await expect(json('POST', `/boards/${board.id}/items/file`, { ids: [b.id], date: 'soon' })).rejects.toThrow('400')
    await json('DELETE', `/boards/${board.id}`)
  })

  it('sets aside the files no image points to, a while after, and puts them back when they are pointed to again', async () => {
    const { sweepAssets, restoreRemoved, REMOVED_DIR } = await import('./lib/media.ts')
    const { ASSETS_DIR } = await import('../db/logs/client.ts')
    const fs = await import('node:fs')
    const board = await json<BoardDTO>('POST', '/boards', { title: 'Sweep' })
    const kept = await upload<BoardItemDTO>(`/boards/${board.id}/items`, { x: '0', y: '0' })
    const gone = await upload<BoardItemDTO>(`/boards/${board.id}/items`, { x: '0', y: '0' })
    const name = (i: BoardItemDTO) => path.basename(i.url)
    fs.writeFileSync(path.join(ASSETS_DIR, 'linked.png'), 'x')
    const entry = await json<{ nodes: { id: string }[] }>('POST', '/entries', { date: '2026-12-06', title: 'Link', nodes: [{ content: 'see ![](/assets/linked.png)' }] })
    expect(entry.nodes).toHaveLength(1)
    await json('POST', `/boards/${board.id}/items/remove`, { ids: [gone.id] })

    // Just removed: the upload might still be on its way, and an undo can still bring it back.
    expect(sweepAssets().moved).toBe(0)
    const later = Date.now() + 2 * 3_600_000
    expect(sweepAssets(later).moved).toBeGreaterThanOrEqual(1)
    const left = fs.readdirSync(ASSETS_DIR)
    expect(left).toContain(name(kept))
    expect(left).toContain('linked.png') // named in a node's text
    expect(left).not.toContain(name(gone))
    expect(fs.readdirSync(REMOVED_DIR)).toContain(name(gone))

    // The removal is undone after all (or a backup restored): the file comes back.
    await undo()
    expect(restoreRemoved()).toBe(1)
    expect(fs.readdirSync(ASSETS_DIR)).toContain(name(gone))
    // What stays set aside is deleted a month on.
    fs.writeFileSync(path.join(REMOVED_DIR, 'old.png'), 'x')
    expect(sweepAssets(later + 31 * 86_400_000).deleted).toBeGreaterThanOrEqual(1)
    expect(fs.existsSync(path.join(REMOVED_DIR, 'old.png'))).toBe(false)
  })
})
