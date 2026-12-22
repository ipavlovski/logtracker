import { mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { TaskDTO } from '../shared/types.ts'

// Undo over HTTP: a change sent with x-undo-scope is one step on that tab's stack, in whichever database it lands.
const root = mkdtempSync(path.join(os.tmpdir(), 'logtracker-undo-'))
process.env.LOGTRACKER_DATA_DIR = path.join(root, 'data')
process.env.NODE_ENV = 'test'
let app: typeof import('./app.ts').app

beforeAll(async () => {
  app = (await import('./app.ts')).app
})
afterAll(async () => {
  await (await import('./db/testing.ts')).removeDataDir(root)
})

async function send(method: string, url: string, body?: unknown, scope?: string) {
  const headers: Record<string, string> = {}
  if (body) headers['content-type'] = 'application/json'
  if (scope) headers['x-undo-scope'] = scope
  const res = await app.request(url, { method, headers, body: body ? JSON.stringify(body) : undefined })
  return { status: res.status, json: (await res.json()) as any, step: res.headers.has('x-undo') ? decodeURIComponent(res.headers.get('x-undo')!) : null, toast: res.headers.has('x-undo-toast') }
}
const tasksOf = async (tag: string) => ((await send('GET', `/api/tasks?tag=${tag}`)).json.tasks as TaskDTO[]).map((t) => t.text)

describe('undo over the API', () => {
  it('undoes and redoes a tab’s changes, and leaves unscoped callers alone', async () => {
    const p = { id: 'project/house' }
    const a = await send('POST', '/api/tasks', { tags: [p.id], text: 'roof' }, 'tasks')
    expect([a.step, a.toast]).toEqual(['Add task', false])
    // No scope (the MCP server, the extension): not a step.
    const b = await send('POST', '/api/tasks', { tags: [p.id], text: 'walls' })
    expect(b.step).toBeNull()

    const del = await send('DELETE', `/api/tasks/${a.json.id}`, undefined, 'tasks')
    expect([del.step, del.toast]).toEqual(['Delete task', true])
    expect(await tasksOf(p.id)).toEqual(['walls'])

    // Another tab's stack is its own.
    expect((await send('POST', '/api/undo', { scope: 'calendar' })).status).toBe(400)
    expect((await send('POST', '/api/undo', { scope: 'tasks' })).json).toEqual({ label: 'Delete task' })
    expect((await tasksOf(p.id)).sort()).toEqual(['roof', 'walls'])
    expect((await send('POST', '/api/redo', { scope: 'tasks' })).json).toEqual({ label: 'Delete task' })
    expect(await tasksOf(p.id)).toEqual(['walls'])
    expect((await send('GET', '/api/undo/state?scope=tasks')).json).toMatchObject({ undo: 'Delete task' })

    // A deleted task comes back with its tags: the step spans both databases.
    await send('POST', '/api/undo', { scope: 'tasks' })
    expect((await tasksOf(p.id)).sort()).toEqual(['roof', 'walls'])
    // Deleting a tag untags the tasks; undoing that tags them again.
    await send('POST', '/api/logs/tags/delete', { tag: 'project/house' }, 'tasks')
    expect(await tasksOf(p.id)).toEqual([])
    await send('POST', '/api/undo', { scope: 'tasks' })
    expect((await tasksOf(p.id)).sort()).toEqual(['roof', 'walls'])
  })

  it('brings back a deleted logs entry with its nodes and tags', async () => {
    const e = (await send('POST', '/api/logs/entries', { date: '2026-12-01', title: 'Trip', tags: ['travel/japan'] }, 'logs')).json
    await send('POST', '/api/logs/nodes', { entryId: e.id, content: 'Kyoto' }, 'logs')
    const day = async () => (await send('GET', '/api/logs/journal/2026-12-01')).json
    const before = await day()
    const del = await send('DELETE', `/api/logs/entries/${e.id}`, undefined, 'logs')
    expect(del.step).toBe('Delete entry')
    expect(await day()).not.toEqual(before)
    await send('POST', '/api/undo', { scope: 'logs' })
    expect(await day()).toEqual(before)
  })

  it('puts filed text back into the day’s notes when the entry is undone', async () => {
    const note = async () => (await send('GET', '/api/logs/day-notes/2026-12-02')).json.content as string
    // The window files the paragraph, then saves the notes without it.
    const made = await send('POST', '/api/logs/entries', { date: '2026-12-02', title: 'Idea', nodes: [{ content: 'second' }], filed: { date: '2026-12-02', text: 'Idea\nsecond' } }, 'logs')
    expect(made.step).toBe('File as entry')
    await send('PUT', '/api/logs/day-notes/2026-12-02', { content: 'first' }, 'logs')
    await send('POST', '/api/undo', { scope: 'logs' })
    expect(await note()).toBe('first\nIdea\nsecond')
    expect((await send('GET', '/api/logs/journal/2026-12-02')).json.entries).toEqual([])
    await send('POST', '/api/redo', { scope: 'logs' })
    expect(await note()).toBe('first')
    expect((await send('GET', '/api/logs/journal/2026-12-02')).json.entries.map((e: any) => e.title)).toEqual(['Idea'])
  })
})
