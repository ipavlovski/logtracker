import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AiChatDTO } from '../../../shared/types.ts'
import type { ParsedChat } from '@logtracker/ai-sources/chat.ts'

const dataDir = mkdtempSync(path.join(os.tmpdir(), 'logtracker-ai-'))
process.env.LOGTRACKER_DATA_DIR = dataDir
let importer: typeof import('./importer.ts')

beforeAll(async () => {
  importer = await import('./importer.ts')
})
afterAll(async () => {
  const { closeDb } = await import('../../db/client.ts')
  closeDb()
  rmSync(dataDir, { recursive: true, force: true })
})

const T = new Date('2026-12-02T10:00:00').getTime()

function chat(over: Partial<ParsedChat> & Pick<ParsedChat, 'source' | 'externalId'>): ParsedChat {
  return {
    title: 'A chat',
    startedAt: T,
    updatedAt: T + 60_000,
    messages: [
      { role: 'user', text: 'first   prompt\nwith a newline', ts: T },
      { role: 'assistant', text: 'reply', ts: T + 1000 },
      { role: 'user', text: 'second prompt', ts: T + 60_000 },
    ],
    meta: {},
    ...over,
  }
}

const list = (q?: string): AiChatDTO[] => importer.listChats(T - 3_600_000, T + 3_600_000, q)
const byId = (id: string) => list().find((c) => c.id === id)!

describe('AI chats', () => {
  it('keeps every prompt, flattened to one line', () => {
    importer.upsertChat(chat({ source: 'claude-chat', externalId: 'c1' }))
    expect(byId('claude-chat:c1').prompts).toEqual([
      { at: T, text: 'first prompt with a newline' },
      { at: T + 60_000, text: 'second prompt' },
    ])
  })

  it('links each chat to its desktop app', () => {
    importer.upsertChat(chat({ source: 'claude-code', externalId: 's-vscode', meta: { entrypoint: 'claude-vscode' } }))
    importer.upsertChat(chat({ source: 'claude-code', externalId: 's-desk', meta: { entrypoint: 'claude-desktop', desktopSessionId: 'local_abc' } }))
    importer.upsertChat(chat({ source: 'claude-code', externalId: 's-cli', meta: { entrypoint: 'cli' } }))
    importer.upsertChat(chat({ source: 'gemini-chat', externalId: 'g1' }))
    expect(byId('claude-chat:c1').appUrl).toBe('claude://claude.ai/chat/c1')
    importer.upsertChat(chat({ source: 'gemini-code', externalId: 'a1' }))
    expect(byId('claude-code:s-vscode').appUrl).toBe('claude://resume?session=s-vscode')
    expect(byId('claude-code:s-desk').appUrl).toBe('claude://code/continue?session=local_abc')
    expect(byId('claude-code:s-cli').appUrl).toBe('claude://resume?session=s-cli')
    expect(byId('gemini-code:a1').appUrl).toBe('antigravity://open')
    expect(byId('gemini-chat:g1').appUrl).toBeNull()
  })

  it('updates a chat whose prompts changed, even with the same count and title', () => {
    const p = chat({ source: 'claude-chat', externalId: 'c1' })
    p.messages[2] = { role: 'user', text: 'second prompt, edited', ts: T + 60_000 }
    expect(importer.upsertChat(p)).toBe('updated')
    expect(byId('claude-chat:c1').prompts[1]!.text).toBe('second prompt, edited')
    expect(importer.upsertChat(p)).toBe('unchanged')
  })

  it('finds chats by what a prompt said', () => {
    expect(list('edited').map((c) => c.id)).toEqual(['claude-chat:c1'])
  })
})
