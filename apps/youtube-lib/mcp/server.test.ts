import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer } from './server.ts'

// The MCP server end to end: an MCP client calls its tools against a test catalog (web/server/test-setup.ts).

let client: Client

beforeAll(async () => {
  const { db } = await import('../web/server/db/client.ts')
  const { ytVideos } = await import('../web/server/db/schema.ts')
  const video = (id: string, title: string, channel: string, day: number) => {
    const addedDate = `2026-10-${String(day).padStart(2, '0')}`
    return { id, title, channel, addedAt: day, addedDate, updatedAt: 0 }
  }
  db.insert(ytVideos)
    .values([video('v1', 'Drilling a water well by hand', 'WellCo', 1), video('v2', 'PowerToys tips', 'WinTips', 2), video('v3', 'Casing a well', 'WellCo', 3)])
    .run()

  const [a, b] = InMemoryTransport.createLinkedPair()
  await createServer().connect(a)
  client = new Client({ name: 'test', version: '0' })
  await client.connect(b)
})
afterAll(() => client.close())

async function call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const res = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean }
  if (res.isError) throw new Error(res.content[0]!.text)
  return JSON.parse(res.content[0]!.text) as T
}

type Page = { total: number; offset: number; videos: { id: string; category: string | null; tags: string[] }[] }
const ids = (p: Page) => p.videos.map((v) => v.id)

describe('mcp server', () => {
  it('lists its tools', async () => {
    expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual(['delete_tag', 'get_video', 'import_playlists', 'list_categories', 'list_tags', 'list_videos', 'move_tag', 'set_category', 'set_tags'])
  })

  it('lists videos newest first, paged and filtered, with links', async () => {
    expect(ids(await call<Page>('list_videos'))).toEqual(['v3', 'v2', 'v1'])
    expect(await call<Page>('list_videos', { limit: 1, offset: 1 })).toMatchObject({
      total: 3,
      offset: 1,
      videos: [{ id: 'v2', title: 'PowerToys tips', channel: 'WinTips', added: '2026-10-02', category: null, tags: [], link: 'http://localhost:5200/?v=v2' }],
    })
    expect(ids(await call<Page>('list_videos', { query: 'wellco' }))).toEqual(['v3', 'v1'])
    expect(ids(await call<Page>('list_videos', { channel: 'wellco', from: '2026-10-02' }))).toEqual(['v3'])
    expect((await call<Page>('list_videos', { limit: 1, fields: ['id', 'title'] })).videos).toEqual([{ id: 'v3', title: 'Casing a well' }])
  })

  it('adds tags to the current ones, or replaces them', async () => {
    const tagsOf = async (id: string) => (await call<{ tags: string[] }>('get_video', { id })).tags
    expect(await call('set_tags', { items: [{ id: 'v1', tags: ['Build:Well'] }, { id: 'nope', tags: ['x'] }] })).toEqual({ updated: 1, errors: [{ id: 'nope', error: 'video not found' }] })
    expect(await tagsOf('v1')).toEqual(['build/well'])
    expect(await call('set_tags', { items: [{ id: 'v1', tags: ['build/well/drilling', 'build/well'] }] })).toEqual({ updated: 1 })
    expect(await tagsOf('v1')).toEqual(['build/well', 'build/well/drilling'])
    expect(await call('set_tags', { items: [{ id: 'v1', tags: ['build/well/drilling'] }, { id: 'v3', tags: ['build/well/casing'] }], mode: 'replace' })).toEqual({ updated: 2 })
    expect(await tagsOf('v1')).toEqual(['build/well/drilling'])
    expect(await call('list_tags')).toEqual([
      { path: 'build/well/casing', videos: 1 },
      { path: 'build/well/drilling', videos: 1 },
    ])
    expect(ids(await call<Page>('list_videos', { tag: 'build' }))).toEqual(['v3', 'v1'])
  })

  it('sets one category per video', async () => {
    expect(await call('set_category', { items: [{ id: 'v1', category: '$Water/Well' }, { id: 'v2', category: 'software' }, { id: 'nope', category: 'x' }] })).toEqual({
      updated: 2,
      errors: [{ id: 'nope', error: 'video not found' }],
    })
    expect(await call('set_category', { items: [{ id: 'v2', category: 'software/windows' }] })).toEqual({ updated: 1 })
    expect(await call('list_categories')).toEqual([
      { path: 'software/windows', videos: 1 },
      { path: 'water/well', videos: 1 },
    ])
    expect(ids(await call<Page>('list_videos', { category: 'software' }))).toEqual(['v2'])
    expect(ids(await call<Page>('list_videos', { uncategorized: true }))).toEqual(['v3'])
    expect(await call('set_category', { items: [{ id: 'v2', category: null }] })).toEqual({ updated: 1 })
    expect(await call('get_video', { id: 'v2' })).toMatchObject({ category: null })
  })

  it('renames and deletes tags, and reads one video', async () => {
    await call('move_tag', { kind: 'tag', from: 'build/well', to: 'water/well' })
    expect(await call('get_video', { id: 'v1' })).toMatchObject({ id: 'v1', category: 'water/well', tags: ['water/well/drilling'], url: 'https://www.youtube.com/watch?v=v1', notes: '' })
    expect(await call('delete_tag', { kind: 'tag', tag: 'water/well/casing' })).toEqual({ ok: true, tags: 1 })
    expect(await call('get_video', { id: 'v3' })).toMatchObject({ tags: [] })
  })

  it('reports errors as tool errors', async () => {
    await expect(call('get_video', { id: 'nope' })).rejects.toThrow('no video nope')
    await expect(call('move_tag', { kind: 'tag', from: 'nope', to: 'x' })).rejects.toThrow('tag nope not found')
    await expect(call('move_tag', { kind: 'category', from: 'nope', to: 'x' })).rejects.toThrow('category nope not found')
  })
})
