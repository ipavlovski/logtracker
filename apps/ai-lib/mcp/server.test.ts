import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ChatMessage } from '../shared/types.ts'
import { createServer, snippet } from './server.ts'

// The MCP server end to end: an MCP client calls its tools against a test library (web/server/test-setup.ts).

let client: Client
const T = (d: string, h = 10) => new Date(`${d}T${String(h).padStart(2, '0')}:00:00`).getTime()

beforeAll(async () => {
  const { upsertChat } = await import('../web/server/lib/ai/importer.ts')
  const msgs = (day: string, ...pairs: [string, string][]): ChatMessage[] => pairs.flatMap(([q, a], i) => [
    { role: 'user' as const, text: q, ts: T(day) + i },
    { role: 'assistant' as const, text: a, ts: null, ...(i === 0 && { tools: [{ name: 'Bash', summary: 'pnpm test' }] }) },
  ])
  upsertChat({ source: 'claude-code', externalId: 's1', title: 'Fix the well pump', startedAt: T('2026-10-01'), updatedAt: T('2026-10-01'), messages: msgs('2026-10-01', ['Why does the pump short-cycle?', 'The pressure switch is set too narrow.'], ['And the tank?', 'Precharge it to 2 psi under cut-in.']), meta: { cwd: '/home/me/pump' } })
  upsertChat({ source: 'claude-chat', externalId: 'c1', title: 'Chicken coop hinges', startedAt: T('2026-10-03'), updatedAt: T('2026-10-03'), messages: msgs('2026-10-03', ['Best hinge?', 'A strap hinge.']), meta: {} })
  upsertChat({ source: 'gemini-chat', externalId: 'g1', title: '', startedAt: T('2026-10-05'), updatedAt: T('2026-10-05'), messages: msgs('2026-10-05', ['Pressure tank sizing', 'Use drawdown.']), meta: {} })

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

type Row = { id: string; title: string; source: string; date: string; prompts: number; link: string }

describe('ai-lib MCP tools', () => {
  it('lists chats newest first with links, filtered by source and dates', async () => {
    const all = await call<{ total: number; chats: Row[] }>('list_chats')
    expect(all.chats.map((c) => c.title)).toEqual(['Pressure tank sizing', 'Chicken coop hinges', 'Fix the well pump'])
    expect(all.chats[2]).toEqual({ id: 'claude-code:s1', source: 'claude-code', title: 'Fix the well pump', date: '2026-10-01', prompts: 2, link: 'http://localhost:5190/?chat=claude-code%3As1' })
    expect((await call<{ chats: Row[] }>('list_chats', { source: 'claude-chat' })).chats.map((c) => c.id)).toEqual(['claude-chat:c1'])
    expect((await call<{ chats: Row[] }>('list_chats', { from: '2026-10-02', to: '2026-10-04' })).chats.map((c) => c.id)).toEqual(['claude-chat:c1'])
    expect((await call<{ total: number; chats: Row[] }>('list_chats', { limit: 1, offset: 1 })).chats.map((c) => c.id)).toEqual(['claude-chat:c1'])
  })

  it('searches transcripts, pointing at the prompt that matched', async () => {
    const res = await call<{ chats: (Row & { match: { prompt: number; snippet: string; link: string } })[] }>('search_chats', { query: 'precharge' })
    expect(res.chats.map((c) => c.id)).toEqual(['claude-code:s1'])
    expect(res.chats[0]!.match).toMatchObject({ prompt: 1, snippet: 'Precharge it to 2 psi under cut-in.', link: 'http://localhost:5190/?chat=claude-code%3As1&turn=1' })
    // Words of the stored JSON's field names are not in any chat.
    expect((await call<{ total: number }>('search_chats', { query: 'role' })).total).toBe(0)
    // Tool calls count (every fixture chat ran one).
    expect((await call<{ total: number }>('search_chats', { query: 'pnpm' })).total).toBe(3)
  })

  it('reads a chat a page of prompts at a time', async () => {
    const first = await call<{ meta: object; next?: { fromPrompt: number }; messages: { prompt: number; role: string; text: string; tools?: string[] }[] }>('get_chat', { id: 'claude-code:s1', prompts: 1 })
    expect(first.meta).toEqual({ cwd: '/home/me/pump' })
    expect(first.next).toEqual({ fromPrompt: 1 })
    expect(first.messages.map((m) => [m.prompt, m.role, m.text, m.tools])).toEqual([
      [0, 'user', 'Why does the pump short-cycle?', undefined],
      [0, 'assistant', 'The pressure switch is set too narrow.', ['Bash: pnpm test']],
    ])
    const second = await call<{ next?: object; messages: { prompt: number }[] }>('get_chat', { id: 'claude-code:s1', fromPrompt: 1 })
    expect(second.next).toBeUndefined()
    expect(second.messages.map((m) => m.prompt)).toEqual([1, 1])
    await expect(call('get_chat', { id: 'nope' })).rejects.toThrow('no chat nope')
  })

  it('counts prompts per day and chats per source', async () => {
    expect(await call('prompt_activity', { from: '2026-10-02' })).toEqual({
      days: [
        { date: '2026-10-03', count: 1 },
        { date: '2026-10-05', count: 1 },
      ],
      chatsPerSource: { 'claude-chat': 1, 'claude-code': 1, 'gemini-chat': 1 },
    })
  })

  it('cuts snippets around the first match', () => {
    expect(snippet('a'.repeat(300) + ' needle ' + 'b'.repeat(300), 'NEEDLE', 60)).toMatch(/^…a+ needle b+…$/)
    expect(snippet('nothing here', 'needle')).toBeNull()
  })
})
