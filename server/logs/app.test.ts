import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { EntryDTO, NodeDTO, TagInfo, JournalDay } from '../../shared/logs/types.ts'

// The db client reads LOGTRACKER_DATA_DIR at import time, so the app is imported after setting it.
const dataDir = mkdtempSync(path.join(os.tmpdir(), 'logcadence-'))
process.env.LOGTRACKER_DATA_DIR = dataDir
let app: typeof import('../app.ts').app
let flush: () => void

beforeAll(async () => {
  app = (await import('../app.ts')).app
  flush = (await import('./lib/journalFiles.ts')).flushJournalFiles
})
// Databases closed first: Windows can't delete open database files.
afterAll(async () => {
  await (await import('../db/testing.ts')).removeDataDir(dataDir)
})

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await app.request(url, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = await res.json()
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${JSON.stringify(json)}`)
  return json as T
}

const day = (date: string) => req<{ entries: EntryDTO[] }>('GET', `/api/logs/journal/${date}`).then((r) => r.entries)
const tagList = () => req<{ tags: TagInfo[] }>('GET', '/api/logs/tags').then((r) => r.tags)

describe('entries and nodes', () => {
  it('creates an entry with normalized tags and a default node', async () => {
    const e = await req<EntryDTO>('POST', '/api/logs/entries', { date: '2026-09-20', title: 'SSD check', tags: ['#DEV', 'Dev', 'hardware: disk'] })
    expect(e.tags).toEqual(['dev', 'hardware/disk'])
    expect(e.nodes).toHaveLength(1)
    expect((await day('2026-09-20')).map((x) => x.id)).toEqual([e.id])
  })

  it('inserts after a given entry and keeps day order', async () => {
    const [first] = await day('2026-09-20')
    const last = await req<EntryDTO>('POST', '/api/logs/entries', { date: '2026-09-20', title: 'last' })
    const mid = await req<EntryDTO>('POST', '/api/logs/entries', { date: '2026-09-20', title: 'mid', afterEntryId: first!.id })
    expect((await day('2026-09-20')).map((x) => x.id)).toEqual([first!.id, mid.id, last.id])
  })

  it('edits nodes and mirrors the day to markdown', async () => {
    const [e] = await day('2026-09-20')
    const n = await req<NodeDTO>('POST', '/api/logs/nodes', { entryId: e!.id, content: 'Get-PhysicalDisk', position: 5 })
    await req('PATCH', `/api/logs/nodes/${n.id}`, { content: 'Get-PhysicalDisk | Format-Table' })
    flush()
    const md = readFileSync(path.join(dataDir, 'journals', '2026_09_20.md'), 'utf8')
    expect(md).toContain('# Sep 20th, 2026')
    expect(md).toContain('- Get-PhysicalDisk | Format-Table')
    expect(md).toContain('tags:: dev, hardware/disk')
  })

  it('logs events', async () => {
    const { events } = await req<{ events: { op: string; entity: string }[] }>('GET', '/api/logs/events?limit=5')
    expect(events[0]).toMatchObject({ entity: 'node', op: 'edit' })
  })

  it('archives a selection and hides it from tag listings', async () => {
    const e = await req<EntryDTO>('POST', '/api/logs/entries', { date: '2026-09-21', title: 'old note', tags: ['dev/old'] })
    await req('POST', '/api/logs/archive', { entryIds: [e.id], archived: true })
    const visible = await req<{ entries: EntryDTO[] }>('GET', '/api/logs/tags/entries?tag=dev')
    expect(visible.entries.map((x) => x.id)).not.toContain(e.id)
    const all = await req<{ entries: EntryDTO[] }>('GET', '/api/logs/tags/entries?tag=dev&archived=1')
    expect(all.entries[0]!.id).toBe(e.id) // newest day first
    expect((await tagList()).find((t) => t.path === 'dev/old')).toMatchObject({ path: 'dev/old', active: 0, archived: 1 })
  })

  it('counts entries per day for the dashboard, leaving out archived ones', async () => {
    const days = (d: string) => req<{ days: { date: string; count: number }[] }>('GET', `/api/logs/journal-activity?from=${d}`).then((r) => r.days)
    expect(await days('2026-09-01')).toEqual([{ date: '2026-09-20', count: 3 }])
    expect(await days('2026-09-21')).toEqual([])
  })
})

describe('tag operations', () => {
  it('renames a subtree and merges on collision', async () => {
    await req('POST', '/api/logs/entries', { date: '2026-09-22', title: 'a', tags: ['system/windows/powertoys'] })
    await req('POST', '/api/logs/entries', { date: '2026-09-22', title: 'b', tags: ['os/win/powertoys', 'os/win'] })
    await req('POST', '/api/logs/tags/rename', { from: 'system/windows', to: 'os/win' })
    const paths = (await tagList()).map((t) => t.path)
    expect(paths).toContain('os/win/powertoys')
    expect(paths.some((p) => p.startsWith('system'))).toBe(false)
    const listed = await req<{ entries: EntryDTO[] }>('GET', '/api/logs/tags/entries?tag=os:win:powertoys')
    expect(listed.entries.map((e) => e.title).sort()).toEqual(['a', 'b'])
  })

  it('refuses to move a tag into its own subtree', async () => {
    await expect(req('POST', '/api/logs/tags/rename', { from: 'os', to: 'os/x' })).rejects.toThrow(/400/)
  })

  it('branches selected entries into a sub-tag', async () => {
    const listed = await req<{ entries: EntryDTO[] }>('GET', '/api/logs/tags/entries?tag=os:win:powertoys')
    const a = listed.entries.find((e) => e.title === 'a')!
    await req('POST', '/api/logs/tags/branch', { from: 'os/win/powertoys', to: 'os/win/powertoys/fancyzones', entryIds: [a.id] })
    const exact = await req<{ entries: EntryDTO[] }>('GET', '/api/logs/tags/entries?tag=os:win:powertoys&sub=0')
    expect(exact.entries.map((e) => e.title)).toEqual(['b'])
  })

  it('deletes a tag subtree without deleting entries', async () => {
    await req('POST', '/api/logs/tags/delete', { tag: 'os' })
    expect((await tagList()).some((t) => t.path.startsWith('os'))).toBe(false)
    expect((await day('2026-09-22')).map((e) => e.tags)).toEqual([[], []])
  })
})

describe('search', () => {
  it('matches all terms across titles and node content', async () => {
    const { hits } = await req<{ hits: { nodeId: string | null; snippet: string }[] }>('GET', '/api/logs/search?q=physicaldisk%20format')
    expect(hits).toHaveLength(1)
    expect(hits[0]!.snippet).toContain('Format-Table')
  })

  it('finds part of a word through the index, follows edits and deletes, and reads row by row for a short term', async () => {
    const find = async (q: string) => (await req<{ hits: { entryId: string; nodeId: string | null; title: string }[] }>('GET', `/api/logs/search?q=${encodeURIComponent(q)}`)).hits
    const entry = await req<{ id: string }>('POST', '/api/logs/entries', { date: '2026-09-25', title: 'Zeppelinwerk "notes"' })
    expect((await find('ppelinw')).map((h) => h.entryId)).toEqual([entry.id])
    expect((await find('ZEPPELIN "notes"')).map((h) => h.entryId)).toEqual([entry.id])
    // Two characters: no trigram, so the titles are read.
    expect((await find('zeppelinwerk "n')).map((h) => h.entryId)).toEqual([entry.id])
    await req('PATCH', `/api/logs/entries/${entry.id}`, { title: 'Airship' })
    expect(await find('zeppelin')).toEqual([])
    expect((await find('airship')).map((h) => h.entryId)).toEqual([entry.id])
    await req('DELETE', `/api/logs/entries/${entry.id}`)
    expect(await find('airship')).toEqual([])
    // Nothing is left behind in the index.
    const { db } = await import('../db/logs/client.ts')
    const n = (sql: string) => (db.$client.prepare(sql).get() as { n: number }).n
    expect(n('SELECT count(*) AS n FROM search_fts')).toBe(n('SELECT (SELECT count(*) FROM entries) + (SELECT count(*) FROM nodes) + (SELECT count(*) FROM day_notes) AS n'))
    expect(n('SELECT count(*) AS n FROM search_map')).toBe(n('SELECT count(*) AS n FROM search_fts'))
  })
})

describe('images', () => {
  const upload = async (nodeId: string, name: string) => {
    const form = new FormData()
    form.append('file', new File([new Uint8Array([137, 80, 78, 71])], name, { type: 'image/png' }))
    const res = await app.request(`/api/logs/nodes/${nodeId}/images`, { method: 'POST', body: form })
    return ((await res.json()) as { image: { id: string; url: string } }).image
  }

  it('reorders a gallery so any image can become the thumbnail', async () => {
    const entry = await req<EntryDTO>('POST', '/api/logs/entries', { date: '2026-09-25', title: 'gallery', nodes: [{ content: 'pics' }] })
    const nodeId = entry.nodes[0]!.id
    const [a, b, c] = [await upload(nodeId, 'a.png'), await upload(nodeId, 'b.png'), await upload(nodeId, 'c.png')]
    await req('POST', `/api/logs/nodes/${nodeId}/images/order`, { ids: [c!.id, b!.id, a!.id] })
    expect((await day('2026-09-25'))[0]!.nodes[0]!.images.map((i) => i.id)).toEqual([c!.id, b!.id, a!.id])

    const bad = await app.request(`/api/logs/nodes/${nodeId}/images/order`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: [c!.id, a!.id] }) })
    expect(bad.status).toBe(400)
  })

  it('removes an image from its node but keeps the file for undo', async () => {
    const node = (await day('2026-09-25'))[0]!.nodes[0]!
    const img = node.images[0]!
    const res = await req<{ activeImageId: string | null }>('DELETE', `/api/logs/images/${img.id}`)
    const after = (await day('2026-09-25'))[0]!.nodes[0]!
    expect(after.images.map((i) => i.id)).not.toContain(img.id)
    expect(res.activeImageId).toBe(after.activeImageId)
    // The asset file is still there, and the event holds what an undo needs.
    expect(readFileSync(path.join(dataDir, 'assets', img.url.split('/').at(-1)!))).toHaveLength(4)
    const { events } = await req<{ events: { entity: string; op: string; payload: Record<string, unknown> }[] }>('GET', '/api/logs/events?limit=1')
    expect(events[0]).toMatchObject({ entity: 'image', op: 'delete', payload: { nodeId: node.id, mime: 'image/png' } })
    expect(events[0]!.payload.file).toBeTruthy()
  })

  it('takes pasted videos into the gallery but nothing else', async () => {
    const entry = await req<EntryDTO>('POST', '/api/logs/entries', { date: '2026-09-26', title: 'clip', nodes: [{ content: 'recording' }] })
    const nodeId = entry.nodes[0]!.id
    const post = (file: File) => {
      const form = new FormData()
      form.append('file', file)
      return app.request(`/api/logs/nodes/${nodeId}/images`, { method: 'POST', body: form })
    }
    expect((await post(new File([new Uint8Array([1, 2, 3])], 'ShareX.mp4', { type: 'video/mp4' }))).status).toBe(201)
    expect((await post(new File(['x'], 'notes.txt', { type: 'text/plain' }))).status).toBe(400)
    const [video] = (await day('2026-09-26'))[0]!.nodes[0]!.images
    expect(video).toMatchObject({ mime: 'video/mp4', url: expect.stringMatching(/\.mp4$/) })
  })
})

describe('categories and tags', () => {
  it("keeps an entry's project, one spelling per project", async () => {
    const D = '2026-07-03'
    const a = await req<EntryDTO>('POST', '/api/logs/entries', { date: D, title: 'Views', project: '  Content   Catalog ' })
    expect(a.project).toBe('Content Catalog')
    // Typed in another case: the project as it is spelled already.
    const b = await req<EntryDTO>('POST', '/api/logs/entries', { date: D, title: 'Search', project: 'content catalog' })
    expect(b.project).toBe('Content Catalog')
    const c = await req<EntryDTO>('POST', '/api/logs/entries', { date: D, title: 'Else' })
    expect(c.project).toBeNull()
    expect((await req<{ projects: unknown[] }>('GET', '/api/logs/projects')).projects).toContainEqual({ name: 'Content Catalog', active: 2, archived: 0 })
    const found = await req<{ entries: EntryDTO[] }>('GET', '/api/logs/entries?project=CONTENT%20catalog')
    expect(found.entries.map((e) => e.id).sort()).toEqual([a.id, b.id].sort())
    // Changed, then cleared (null or empty); other fields leave it alone.
    expect((await req<EntryDTO>('PATCH', `/api/logs/entries/${b.id}`, { project: 'Shed' })).project).toBe('Shed')
    expect((await req<EntryDTO>('PATCH', `/api/logs/entries/${b.id}`, { title: 'Roof' })).project).toBe('Shed')
    expect((await req<EntryDTO>('PATCH', `/api/logs/entries/${b.id}`, { project: '' })).project).toBeNull()
    expect((await req<EntryDTO>('PATCH', `/api/logs/entries/${a.id}`, { project: null })).project).toBeNull()
    // Projects are paths: a sub-project takes its project's spelling, and the project's query has its sub-projects.
    expect((await req<EntryDTO>('PATCH', `/api/logs/entries/${a.id}`, { project: 'Tidewater' })).project).toBe('Tidewater')
    expect((await req<EntryDTO>('PATCH', `/api/logs/entries/${b.id}`, { project: ' tidewater / Quote  request /' })).project).toBe('Tidewater/Quote request')
    expect((await req<EntryDTO>('PATCH', `/api/logs/entries/${c.id}`, { project: 'Tidewaterfront' })).project).toBe('Tidewaterfront')
    const under = async (project: string) => (await req<{ entries: EntryDTO[] }>('GET', `/api/logs/entries?project=${encodeURIComponent(project)}`)).entries.map((e) => e.id).sort()
    expect(await under('tidewater')).toEqual([a.id, b.id].sort())
    expect(await under('Tidewater/quote request')).toEqual([b.id])
  })

  it("stores an entry's tags without its category, however they get there", async () => {
    const D = '2026-07-01'
    const e = await req<EntryDTO>('POST', '/api/logs/entries', { date: D, title: 'Filed', category: 'dev', tags: ['dev', 'dev/react', 'shop'] })
    expect(e.tags).toEqual(['react', 'shop'])
    // Tags typed later, and a category picked later.
    expect((await req<EntryDTO>('PATCH', `/api/logs/entries/${e.id}`, { tags: ['react', '#Dev', 'notes'] })).tags).toEqual(['react', 'notes'])
    expect((await req<EntryDTO>('PATCH', `/api/logs/entries/${e.id}`, { category: 'notes' })).tags).toEqual(['react'])
    // Both at once: the new category's tag goes, the old one's stays.
    expect((await req<EntryDTO>('PATCH', `/api/logs/entries/${e.id}`, { category: 'build', tags: ['build/well', 'notes'] })).tags).toEqual(['well', 'notes'])
    // A tag renamed onto the category.
    await req('POST', '/api/logs/tags/rename', { from: 'well', to: 'build/well' })
    expect((await day(D)).find((x) => x.id === e.id)!.tags).toEqual(['well', 'notes'])
    await req('POST', '/api/logs/tags/rename', { from: 'notes', to: 'build' })
    expect((await day(D)).find((x) => x.id === e.id)!.tags).toEqual(['well'])
  })
})


describe("a day's raw notes", () => {
  const D = '2026-06-02'
  const note = (date = D) => req<{ content: string; updatedAt: number | null }>('GET', `/api/logs/day-notes/${date}`)
  const file = () => path.join(dataDir, 'journals', `${D.replaceAll('-', '_')}.md`)

  it('stores the text whole, with unix line ends, and mirrors it above the entries', async () => {
    expect(await note()).toMatchObject({ content: '', updatedAt: null })
    expect(await req('PUT', `/api/logs/day-notes/${D}`, { content: 'well pump\r\n- call driller\n' })).toMatchObject({ content: 'well pump\n- call driller\n' })
    await req('POST', '/api/logs/entries', { date: D, title: 'Filed' })
    flush()
    expect(readFileSync(file(), 'utf8')).toMatch(/^# Jun 2nd, 2026\n\nwell pump\n- call driller\n\n---\n\n## Filed\n/)
    const journalDay = async () => (await req<{ dates: JournalDay[] }>('GET', '/api/logs/journal-dates')).dates.find((d) => d.date === D)
    expect(await journalDay()).toEqual({ date: D, entries: 1, unassigned: 1, notes: true })
    const assigned = await req<EntryDTO>('POST', '/api/logs/entries', { date: D, title: 'Assigned', project: 'well' })
    expect(await journalDay()).toEqual({ date: D, entries: 2, unassigned: 1, notes: true })
    await req('DELETE', `/api/logs/entries/${assigned.id}`)
  })

  it('appends on a line of its own and is found by search', async () => {
    expect((await req<{ content: string }>('POST', `/api/logs/day-notes/${D}/append`, { text: 'casing depth 42m' })).content).toBe('well pump\n- call driller\ncasing depth 42m')
    const { notes } = await req<{ notes: { date: string; snippet: string }[] }>('GET', '/api/logs/search?q=casing%20depth')
    expect(notes).toEqual([{ date: D, snippet: 'well pump - call driller casing depth 42m' }])
  })

  it('imports many days, keeping notes already there unless told to overwrite', async () => {
    const days = [
      { date: D, content: 'from the file' },
      { date: '2026-06-03', content: 'another day' },
    ]
    expect(await req('POST', '/api/logs/day-notes/import', { days })).toEqual({ imported: 1, unchanged: 0, skipped: [D] })
    expect(await req('POST', '/api/logs/day-notes/import', { days, overwrite: true })).toEqual({ imported: 1, unchanged: 1, skipped: [] })
    expect((await note()).content).toBe('from the file')
    expect((await note('2026-06-03')).content).toBe('another day')
  })

  it('has no row, and no mirror file, once the text is blank', async () => {
    await req('PUT', `/api/logs/day-notes/2026-06-03`, { content: ' \n' })
    expect(await note('2026-06-03')).toMatchObject({ content: '', updatedAt: null })
    flush()
    expect(existsSync(path.join(dataDir, 'journals', '2026_06_03.md'))).toBe(false)
    await expect(req('PUT', '/api/logs/day-notes/nope', { content: 'x' })).rejects.toThrow(/400/)

    // The editor says what it typed on top of. Text appended elsewhere meanwhile (the MCP server) is kept…
    const day = '2026-06-04'
    const put = (content: string, base: string) => req<{ content: string; added?: { at: string; text: string }; replaced?: boolean }>('PUT', `/api/logs/day-notes/${day}`, { content, base })
    expect(await put('morning\n', '')).toEqual({ date: day, content: 'morning\n', updatedAt: expect.any(Number) })
    await req('POST', `/api/logs/day-notes/${day}/append`, { text: 'from the phone' })
    expect(await put('morning\nwalked the dog\n', 'morning\n')).toMatchObject({ content: 'morning\nwalked the dog\nfrom the phone', added: { at: 'end', text: '\nfrom the phone' } })
    // …and a rewrite elsewhere loses to what was typed, and says so.
    await req('PUT', `/api/logs/day-notes/${day}`, { content: 'imported over it' })
    expect(await put('morning\nwalked the dog\nfrom the phone\nlunch', 'morning\nwalked the dog\nfrom the phone')).toMatchObject({ content: 'morning\nwalked the dog\nfrom the phone\nlunch', replaced: true })
  })
})
