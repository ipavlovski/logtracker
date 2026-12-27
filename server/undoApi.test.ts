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

  it('lists entries titled "TASK: …" as tasks, and changes the entry through them', async () => {
    const tasks = async () => (await send('GET', '/api/tasks')).json.tasks as TaskDTO[]
    const one = async (id: string) => (await tasks()).find((t) => t.id === id)
    const projects = async () => ((await send('GET', '/api/logs/projects')).json.projects as { name: string; active: number }[]).map((p) => [p.name, p.active])
    const made = (await send('POST', '/api/logs/entries', { date: '2026-12-22', title: 'TASK: Collect doors', project: 'Revit', tags: ['bim'], nodes: [{ content: '- v1.4' }] })).json as { id: string }
    await send('POST', '/api/logs/entries', { date: '2026-12-22', title: 'Task: not one', nodes: [{ content: '' }] })
    const id = `entry:${made.id}`
    expect((await tasks()).filter((t) => t.entry)).toMatchObject([{ id, text: 'Collect doors', project: 'Revit', tags: ['bim'], done: false, entry: { id: made.id, date: '2026-12-22', note: '- v1.4' } }])
    expect(((await send('GET', '/api/tasks?tag=bim')).json.tasks as TaskDTO[]).map((t) => t.id)).toEqual([id])

    // Ticked, moved to a project, reworded: the entry follows, and undo takes it back.
    const entry = async () => ((await send('GET', '/api/logs/entries?date=2026-12-22')).json.entries as { id: string; title: string; project: string | null; done?: boolean }[]).find((e) => e.id === made.id)
    await send('PATCH', `/api/tasks/${id}`, { done: true }, 'tasks')
    expect(await entry()).toMatchObject({ done: true })
    const day = new Date()
    const iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
    expect((await send('GET', `/api/progress?from=${iso}&to=${iso}`)).json.items).toContainEqual(expect.objectContaining({ kind: 'task', id, tag: 'bim', text: 'Collect doors' }))
    await send('POST', '/api/undo', { scope: 'tasks' })
    expect((await one(id))!.done).toBe(false)
    await send('PATCH', `/api/tasks/${id}`, { text: 'Collect windows', project: 'revit/families', due: '2026-12-30' })
    expect(await entry()).toMatchObject({ title: 'TASK: Collect windows', project: 'Revit/families' })
    expect(await one(id)).toMatchObject({ due: '2026-12-30' })

    // A task's project: what its tag says, until it is given one.
    const old = (await send('POST', '/api/tasks', { text: 'old', tags: ['project/revit', 'x'] })).json as TaskDTO
    expect(old).toMatchObject({ project: 'Revit', tags: ['project/revit', 'x'] })
    expect((await send('PATCH', `/api/tasks/${old.id}`, { project: 'Shed' })).json).toMatchObject({ project: 'Shed', tags: ['x'] })
    expect(await projects()).toEqual(expect.arrayContaining([['Revit/families', 1], ['Shed', 0]]))

    // NEXT and DONE: the word stays through a rewording, and reopening a DONE one makes it a TASK.
    const other = async (title: string) => `entry:${((await send('POST', '/api/logs/entries', { date: '2026-12-22', title, nodes: [{ content: '' }] })).json as { id: string }).id}`
    const [next, finished] = [await other('NEXT: Roof'), await other('DONE: Walls')]
    expect(await one(next)).toMatchObject({ text: 'Roof', word: 'NEXT', done: false })
    expect(await one(finished)).toMatchObject({ text: 'Walls', word: 'DONE', done: true, doneAt: null })
    expect((await send('PATCH', `/api/tasks/${next}`, { text: 'Roof trusses' })).json).toMatchObject({ text: 'Roof trusses', word: 'NEXT' })
    expect((await send('PATCH', `/api/tasks/${next}`, { done: true })).json).toMatchObject({ word: 'NEXT', done: true })
    expect((await send('PATCH', `/api/tasks/${finished}`, { done: false })).json).toMatchObject({ text: 'Walls', word: 'TASK', done: false })

    // Taking it off the list leaves the entry.
    await send('DELETE', `/api/tasks/${id}`, undefined, 'tasks')
    expect(await one(id)).toBeUndefined()
    expect(await entry()).toMatchObject({ title: 'Collect windows' })
    await send('POST', '/api/undo', { scope: 'tasks' })
    expect(await one(id)).toMatchObject({ text: 'Collect windows' })
  })

  it('renames, merges and deletes a project on entries and tasks alike', async () => {
    const entry = async (title: string, project: string) => ((await send('POST', '/api/logs/entries', { date: '2026-12-23', title, project })).json as { id: string }).id
    await entry('whole', 'Barn')
    await entry('video', 'Barn/video')
    await entry('tips', 'Barn/video/tips')
    await entry('clip', 'Barn/Clips/Tips')
    await entry('other', 'Barnyard')
    await send('POST', '/api/tasks', { text: 'film', project: 'Barn/video' })
    await send('POST', '/api/tasks', { text: 'tagged', tags: ['project/barn/video', 'x'] })
    const all = async () => {
      const entries = (await send('GET', '/api/logs/entries?date=2026-12-23')).json.entries as { title: string; project: string | null }[]
      const tasks = (await send('GET', '/api/tasks')).json.tasks as TaskDTO[]
      return Object.fromEntries([...entries.map((e) => [e.title, e.project]), ...tasks.filter((t) => ['film', 'tagged'].includes(t.text)).map((t) => [t.text, t.project])])
    }
    const before = { whole: 'Barn', video: 'Barn/video', tips: 'Barn/video/tips', clip: 'Barn/Clips/Tips', other: 'Barnyard', film: 'Barn/video', tagged: 'Barn/video' }
    expect(await all()).toEqual(before)

    // Onto one that exists, in another case: they merge, spelled as it is, at every level.
    const merged = await send('POST', '/api/logs/projects/rename', { from: 'barn/VIDEO', to: 'barn/clips' }, 'logs')
    expect([merged.json, merged.step, merged.toast]).toEqual([{ project: 'Barn/Clips' }, 'Rename project', true])
    expect(await all()).toEqual({ ...before, video: 'Barn/Clips', tips: 'Barn/Clips/Tips', film: 'Barn/Clips', tagged: 'Barn/Clips' })
    await send('POST', '/api/undo', { scope: 'logs' })
    expect(await all()).toEqual(before)

    // Only the case, of the whole tree; what merely starts with the name stays.
    expect((await send('POST', '/api/logs/projects/rename', { from: 'Barn', to: 'barn' }, 'logs')).json).toEqual({ project: 'barn' })
    expect(await all()).toEqual({ whole: 'barn', video: 'barn/video', tips: 'barn/video/tips', clip: 'barn/Clips/Tips', other: 'Barnyard', film: 'barn/video', tagged: 'barn/video' })
    await send('POST', '/api/undo', { scope: 'logs' })

    // Into the project it is in.
    await send('POST', '/api/logs/projects/merge', { from: 'Barn/video', to: 'Barn' }, 'logs')
    expect(await all()).toMatchObject({ video: 'Barn', tips: 'Barn/tips', film: 'Barn', tagged: 'Barn' })
    await send('POST', '/api/undo', { scope: 'logs' })

    expect((await send('POST', '/api/logs/projects/rename', { from: 'Barn', to: 'barn/old' })).status).toBe(400)
    expect((await send('POST', '/api/logs/projects/rename', { from: 'Nowhere', to: 'x' })).status).toBe(400)

    // Selected entries, to a new sub-project.
    const id = await entry('moved', 'Barn')
    expect((await send('POST', '/api/logs/projects/assign', { entryIds: [id], to: 'barn/New' }, 'logs')).json).toEqual({ project: 'Barn/New' })
    expect(await all()).toMatchObject({ moved: 'Barn/New', whole: 'Barn' })

    // Deleted: what had it stays, without a project (a tag that said it goes too).
    await send('POST', '/api/logs/projects/delete', { project: 'Barn' }, 'logs')
    expect(await all()).toEqual({ whole: null, video: null, tips: null, clip: null, moved: null, other: 'Barnyard', film: null, tagged: null })
    await send('POST', '/api/undo', { scope: 'logs' })
    expect(await all()).toEqual({ ...before, moved: 'Barn/New' })
  })
})
