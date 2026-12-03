import Database from 'better-sqlite3'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ChatDTO, ChatSourceInfo, ChatSummary, DayCount, ImportReport, SettingsDTO } from '../../shared/types.ts'

// A fake machine: one home with Claude Code, Antigravity and a Claude export in Downloads.
const root = mkdtempSync(path.join(os.tmpdir(), 'ailib-scan-'))
const home = path.join(root, 'home')
process.env.AILIB_HOMES = home
let app: typeof import('./app.ts').default

const T0 = Date.parse('2026-09-20T10:00:00Z')
const iso = (min: number) => new Date(T0 + min * 60_000).toISOString()

// ── fixtures ──────────────────────────────────────────────────────────────

const ccFile = path.join(home, '.claude', 'projects', '-home-me-proj', 'sess-1.jsonl')
const jsonl = (...recs: object[]) => recs.map((r) => JSON.stringify(r) + '\n').join('')
const ccUser = (text: string, min: number, extra: object = {}) => ({
  type: 'user',
  timestamp: iso(min),
  cwd: '/home/me/proj',
  message: { role: 'user', content: text },
  ...extra,
})
const ccAssistant = (content: object[], min: number, model = 'claude-opus-5-5') => ({ type: 'assistant', timestamp: iso(min), message: { model, content } })

function writeClaudeCode() {
  mkdirSync(path.dirname(ccFile), { recursive: true })
  writeFileSync(
    ccFile,
    jsonl(
      ccUser('<ide_opened_file>The user opened x.ts</ide_opened_file>Fix the <pasted_content id="1">flaky</pasted_content> test', 0),
      ccAssistant([{ type: 'text', text: 'Looking at the test.' }], 1),
      ccAssistant([{ type: 'tool_use', name: 'Bash', input: { command: 'pnpm test', description: 'Run tests' } }], 1),
      { type: 'user', timestamp: iso(2), message: { content: [{ type: 'tool_result', content: 'ok' }] } },
      ccAssistant([{ type: 'text', text: '## Done\n\nThe **race** is fixed.' }], 3),
      ccUser('[Request interrupted by user]', 4),
      ccUser('<task-notification>bg done</task-notification>', 4, { origin: { kind: 'system' } }),
      ccAssistant([{ type: 'text', text: 'No response requested.' }], 4, '<synthetic>'),
      { type: 'ai-title', aiTitle: 'Flaky test', sessionId: 'sess-1' },
      { type: 'ai-title', aiTitle: 'Fix flaky test', sessionId: 'sess-1' },
    ),
  )
}

// Protobuf encoding, just enough for Antigravity steps.
const varint = (n: number) => {
  const b: number[] = []
  for (; n > 127; n = Math.floor(n / 128)) b.push((n & 127) | 128)
  b.push(n)
  return Buffer.from(b)
}
const pb = (n: number, v: number | string | Buffer) => {
  if (typeof v === 'number') return Buffer.concat([varint(n << 3), varint(v)])
  const b = Buffer.from(v)
  return Buffer.concat([varint((n << 3) | 2), varint(b.length), b])
}
const at = (min: number) => pb(5, pb(1, Buffer.concat([pb(1, Math.floor((T0 + min * 60_000) / 1000)), pb(2, 0)])))

function writeAntigravity() {
  const ag = path.join(home, '.gemini', 'antigravity')
  mkdirSync(path.join(ag, 'conversations'), { recursive: true })
  const index = new Database(path.join(ag, 'conversation_summaries.db'))
  index.exec(`create table conversation_summaries (conversation_id text primary key, title text, last_modified_time text,
    workspace_uris text, parent_conversation_id text not null default '', nesting_depth integer not null default 0)`)
  const add = index.prepare('insert into conversation_summaries values (?, ?, ?, ?, ?, ?)')
  add.run('ag-1', 'Build Revit House', '2026-09-21 09:30:00.1234567+00:00', 'file:///C:/work', '', 0)
  add.run('ag-sub', 'Subagent run', '2026-09-21 09:30:00+00:00', '', 'ag-1', 1)
  index.close()
  for (const id of ['ag-1', 'ag-sub']) {
    const conv = new Database(path.join(ag, 'conversations', `${id}.db`))
    conv.exec('create table steps (idx integer primary key, step_type integer, step_payload blob)')
    const step = conv.prepare('insert into steps values (?, ?, ?)')
    step.run(0, 14, Buffer.concat([at(24 * 60), pb(19, pb(2, 'Build a small house'))]))
    step.run(1, 15, Buffer.concat([at(24 * 60 + 1), pb(20, Buffer.concat([pb(3, 'thinking…'), pb(7, Buffer.concat([pb(2, 'run_command'), pb(3, '{"toolSummary":"Create walls"}')]))]))]))
    step.run(2, 132, Buffer.from('tool output'))
    step.run(3, 15, Buffer.concat([at(24 * 60 + 2), pb(20, pb(1, 'Built the house with **4 walls**.'))]))
    conv.close()
  }
}

/** Zip with deflated members. The reader skips CRCs, so they are left zero. */
function zip(files: Record<string, string>): Buffer {
  const local: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text))
    const n = Buffer.from(name)
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(8, 8)
    lh.writeUInt32LE(data.length, 18)
    lh.writeUInt32LE(Buffer.byteLength(text), 22)
    lh.writeUInt16LE(n.length, 26)
    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0)
    ch.writeUInt16LE(8, 10)
    ch.writeUInt32LE(data.length, 20)
    ch.writeUInt32LE(Buffer.byteLength(text), 24)
    ch.writeUInt16LE(n.length, 28)
    ch.writeUInt32LE(offset, 42)
    local.push(lh, n, data)
    central.push(ch, n)
    offset += 30 + n.length + data.length
  }
  const cd = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(Object.keys(files).length, 8)
  end.writeUInt16LE(Object.keys(files).length, 10)
  end.writeUInt32LE(cd.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, cd, end])
}

function writeClaudeExport() {
  const msg = (uuid: string, parent: string, sender: string, text: string, min: number) => ({
    uuid,
    parent_message_uuid: parent,
    sender,
    text,
    content: [{ type: 'text', text }],
    created_at: iso(min),
    attachments: [],
    files: [],
  })
  const conversations = [
    {
      uuid: 'conv-1',
      name: 'Battery pack layout',
      created_at: iso(2 * 24 * 60),
      updated_at: iso(2 * 24 * 60 + 5),
      chat_messages: [
        msg('m1', '00000000-0000-4000-8000-000000000000', 'human', 'Design a 20s6p pack', 2 * 24 * 60),
        msg('m2', 'm1', 'assistant', 'An abandoned answer', 2 * 24 * 60 + 1),
        msg('m3', 'm1', 'assistant', 'Here is a **layout**:\n\n| a | b |\n|---|---|\n| 1 | 2 |', 2 * 24 * 60 + 2),
      ],
    },
  ]
  mkdirSync(path.join(home, 'Downloads'), { recursive: true })
  writeFileSync(path.join(home, 'Downloads', 'conversations-000.zip'), zip({ 'conversations.json': JSON.stringify(conversations) }))
  writeFileSync(path.join(home, 'Downloads', 'unrelated.zip'), zip({ 'a.txt': 'x' }))
}

// ── helpers ───────────────────────────────────────────────────────────────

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

const scan = () => req<{ report: ImportReport }>('POST', '/api/scan').then((r) => r.report)
const chatList = (qs = '') => req<{ chats: ChatSummary[] }>('GET', `/api/chats${qs}`).then((r) => r.chats)
const prompts = (chat: ChatDTO) => chat.messages.filter((m) => m.role === 'user').map((m) => m.text)

beforeAll(async () => {
  writeClaudeCode()
  writeAntigravity()
  writeClaudeExport()
  // No claude.ai session until the live sync tests set one.
  ;(await import('./lib/ai/claudeWeb.ts')).setClaudeWeb(null)
  app = (await import('./app.ts')).default
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

// ── tests ─────────────────────────────────────────────────────────────────

describe('chat import', () => {
  it('imports every local source', async () => {
    const report = await scan()
    expect(report['claude-code']).toMatchObject({ found: 1, created: 1, errors: [] })
    expect(report['gemini-code']).toMatchObject({ found: 1, created: 1, errors: [] }) // the subagent run is left out
    expect(report['claude-chat']).toMatchObject({ found: 1, created: 1, errors: [] })

    const chats = await chatList()
    expect(chats.map((c) => [c.source, c.title, c.date, c.turns])).toEqual([
      ['claude-chat', 'Battery pack layout', '2026-09-22', 1],
      ['gemini-code', 'Build Revit House', '2026-09-21', 1],
      ['claude-code', 'Fix flaky test', '2026-09-20', 1],
    ])
    expect(chats.map((c) => c.id)).toEqual(['claude-chat:conv-1', 'gemini-code:ag-1', 'claude-code:sess-1'])
  })

  it('counts prompts per day', async () => {
    const days = (await req<{ days: DayCount[] }>('GET', '/api/prompt-days?from=2026-09-01')).days
    const chats = await chatList()
    expect(days.sort((a, b) => a.date.localeCompare(b.date))).toEqual(chats.map((c) => ({ date: c.date, count: 1 })).reverse())
    expect((await req<{ days: DayCount[] }>('GET', '/api/prompt-days?from=2026-09-22')).days.map((d) => d.date)).toEqual([chats[0]!.date])
  })

  it('filters by source, day and words in the title or the transcript', async () => {
    expect((await chatList('?source=gemini-code')).map((c) => c.title)).toEqual(['Build Revit House'])
    expect((await chatList('?from=2026-09-21&to=2026-09-21')).map((c) => c.title)).toEqual(['Build Revit House'])
    expect((await chatList('?q=battery%20LAYOUT')).map((c) => c.title)).toEqual(['Battery pack layout'])
    expect(await chatList('?q=race')).toEqual([])
    expect((await chatList('?q=race&text=1')).map((c) => c.title)).toEqual(['Fix flaky test'])
    expect((await app.request('/api/chats?source=gpt')).status).toBe(400)
  })

  it('keeps the full transcript with tool calls, minus IDE context and interruptions', async () => {
    const chat = await req<ChatDTO>('GET', '/api/chats/claude-code:sess-1')
    expect(chat.meta).toMatchObject({ cwd: '/home/me/proj', model: 'claude-opus-5-5' })
    expect(chat.messages.map((m) => [m.role, m.text, m.tools?.map((t) => t.summary)])).toEqual([
      ['user', 'Fix the flaky test', undefined],
      ['assistant', 'Looking at the test.', ['Run tests']],
      ['assistant', '## Done\n\nThe **race** is fixed.', undefined],
    ])
    const ag = await req<ChatDTO>('GET', '/api/chats/gemini-code:ag-1')
    expect(prompts(ag)).toEqual(['Build a small house'])
    expect(ag.messages[1]!.tools).toEqual([{ name: 'run_command', summary: 'Create walls' }])
    // The branch the user ended on, not the abandoned reply.
    expect((await req<ChatDTO>('GET', '/api/chats/claude-chat:conv-1')).messages.map((m) => m.text)).toEqual([
      'Design a 20s6p pack',
      'Here is a **layout**:\n\n| a | b |\n|---|---|\n| 1 | 2 |',
    ])
  })

  it('skips unchanged sources on rescan', async () => {
    const report = await scan()
    expect(report['claude-code']).toMatchObject({ found: 1, unchanged: 1 })
    expect(report['gemini-code']).toMatchObject({ found: 1, unchanged: 1 })
    expect(report['claude-chat']).toMatchObject({ found: 1, unchanged: 1 })
  })

  it('updates a chat that went on', async () => {
    appendFileSync(
      ccFile,
      jsonl(ccUser('Now add a regression test', 10), ccAssistant([{ type: 'text', text: 'Added `race.test.ts`.' }], 11), {
        type: 'ai-title',
        aiTitle: 'Fix flaky test and add regression',
      }),
    )
    expect((await scan())['claude-code']).toMatchObject({ updated: 1 })
    const chat = await req<ChatDTO>('GET', '/api/chats/claude-code:sess-1')
    expect(chat).toMatchObject({ turns: 2, title: 'Fix flaky test and add regression' })
    expect(prompts(chat)).toEqual(['Fix the flaky test', 'Now add a regression test'])
  })

  it('keeps images pasted into a prompt and serves them', async () => {
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
    const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png.toString('base64') } }
    appendFileSync(ccFile, jsonl(ccUser('', 20, { message: { role: 'user', content: [image, { type: 'text', text: 'Why is this red?' }] } }), ccUser('', 21, { message: { role: 'user', content: [image] } })))
    expect((await scan())['claude-code']).toMatchObject({ updated: 1 })
    const chat = await req<ChatDTO>('GET', '/api/chats/claude-code:sess-1')
    const [withText, alone] = chat.messages.filter((m) => m.images)
    expect(withText).toMatchObject({ text: 'Why is this red?', images: [expect.stringMatching(/^[0-9a-f]{32}\.png$/)] })
    expect(alone).toMatchObject({ text: '', images: withText!.images })
    expect(chat.turns).toBe(4)

    const res = await app.request(`/api/images/${withText!.images![0]}`)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(Buffer.from(await res.arrayBuffer())).toEqual(png)
    expect((await app.request('/api/images/..%2Fapp.db')).status).toBe(404)
  })

  it('imports an uploaded Gemini Takeout, grouping prompts into chats by time', async () => {
    const act = (prompt: string, min: number, html: string) => ({
      header: 'Gemini Apps',
      title: `Prompted ${prompt}`,
      time: iso(3 * 24 * 60 + min),
      products: ['Gemini Apps'],
      safeHtmlItem: [{ html }],
    })
    const takeout = [
      act('Follow-up on hinges', 10, '<p>Use &quot;piano&quot; hinges.</p>'),
      act('Best hinge for a chicken coop door?', 0, '<p>A <b>strap hinge</b>.</p><ul><li>galvanized</li></ul>'),
      act('Unrelated later question', 180, '<p>Answer.</p>'),
      { header: 'Gemini Apps', title: 'Used Gemini Apps', time: iso(3 * 24 * 60 + 5), products: ['Gemini Apps'] },
    ]
    const form = new FormData()
    form.append('file', new File([new Uint8Array(zip({ 'Takeout/My Activity/Gemini Apps/MyActivity.json': JSON.stringify(takeout) }))], 'takeout-2026.zip'))
    const res = await app.request('/api/import', { method: 'POST', body: form })
    expect(((await res.json()) as { report: ImportReport }).report['gemini-chat']).toMatchObject({ found: 2, created: 2 })

    const gemini = await chatList('?source=gemini-chat')
    expect(gemini.map((c) => [c.title, c.turns])).toEqual([
      ['Unrelated later question', 1],
      ['Best hinge for a chicken coop door?', 2],
    ])
    const chat = await req<ChatDTO>('GET', `/api/chats/${gemini[1]!.id}`)
    expect(chat.messages.map((m) => m.text)).toEqual(['Best hinge for a chicken coop door?', 'A **strap hinge**.\n\n- galvanized', 'Follow-up on hinges', 'Use "piano" hinges.'])
  })

  it('rejects files that are not chat exports', async () => {
    const form = new FormData()
    form.append('file', new File(['{"hello": 1}'], 'notes.json'))
    const res = await app.request('/api/import', { method: 'POST', body: form })
    expect(res.status).toBe(400)
  })
})

describe('settings', () => {
  it('saves the background scan, and drops a claude.ai session key an earlier version kept', async () => {
    const { DATA_DIR } = await import('./db/client.ts')
    const file = path.join(DATA_DIR, 'settings.json')
    writeFileSync(file, JSON.stringify({ autoScan: true, claudeSessionKey: 'sk-ant-sid01-old' }))
    expect(await req<SettingsDTO>('GET', '/api/settings')).toEqual({ autoScan: true })
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ autoScan: true })
    expect(await req<SettingsDTO>('PATCH', '/api/settings', { autoScan: false })).toEqual({ autoScan: false })
    await req('PATCH', '/api/settings', { autoScan: true })
  })
})

describe('claude.ai live sync', () => {
  const calls: string[] = []
  let org: string | null = 'org-1'
  let expired = false
  const day = 2 * 24 * 60
  const msg = (uuid: string, parent: string, sender: string, content: object[], min: number) => ({ uuid, parent_message_uuid: parent, sender, content, created_at: iso(day + min) })
  // conv-1 is the chat already imported from the export in Downloads; claude.ai has it with a later turn.
  const details: Record<string, object> = {
    'conv-1': {
      uuid: 'conv-1',
      name: 'Battery pack layout',
      model: 'claude-opus-5-5',
      created_at: iso(day),
      updated_at: iso(day + 30),
      current_leaf_message_uuid: 'm5',
      chat_messages: [
        msg('m1', '00000000-0000-4000-8000-000000000000', 'human', [{ type: 'text', text: 'Design a 20s6p pack' }], 0),
        msg('m2', 'm1', 'assistant', [{ type: 'text', text: 'An abandoned answer' }], 1),
        msg('m3', 'm1', 'assistant', [{ type: 'text', text: 'Here is a **layout**.' }], 2),
        {
          ...msg('m4', 'm3', 'human', [{ type: 'text', text: 'Add a BMS' }], 20),
          files: [
            { file_kind: 'image', uuid: 'img-1', file_name: 'wiring.png', preview_url: 'https://claude.ai/api/org-1/files/img-1/preview' },
            { file_kind: 'image', uuid: 'img-2', file_name: 'photo.jpg', preview_url: 'https://elsewhere.example/img-2' },
            { file_kind: 'image', uuid: 'img-gone', file_name: 'gone.png' },
          ],
        },
        msg('m5', 'm4', 'assistant', [{ type: 'tool_use', name: 'artifacts', input: { command: 'create', id: 'b', title: 'BMS', type: 'text/markdown', content: '# BMS', version_uuid: 'v1' } }], 21),
      ],
    },
    'conv-2': {
      uuid: 'conv-2',
      name: 'Hinges',
      created_at: iso(day + 60),
      updated_at: iso(day + 61),
      chat_messages: [msg('n1', '', 'human', [{ type: 'text', text: 'Which hinge?' }], 60), msg('n2', 'n1', 'assistant', [{ type: 'text', text: 'Strap.' }], 61)],
    },
    'conv-3': { uuid: 'conv-3', name: 'Broken', created_at: iso(day), updated_at: iso(day) },
  }
  const listed = () => Object.values(details).map((d) => ({ uuid: (d as { uuid: string }).uuid, name: (d as { name: string }).name, updated_at: (d as { updated_at: string }).updated_at }))
  const detailCalls = () => calls.filter((c) => /chat_conversations\/[^?]+\?tree=true/.test(c)).length

  beforeAll(async () => {
    const { NotSignedInError, setClaudeWeb } = await import('./lib/ai/claudeWeb.ts')
    setClaudeWeb({
      org: async () => org,
      getJson: async (url) => {
        calls.push(url)
        if (expired) throw new NotSignedInError()
        const list = /chat_conversations\?limit=\d+&offset=(\d+)$/.exec(url)
        if (list) {
          const off = Number(list[1])
          return { data: listed().slice(off, off + 2), has_more: off + 2 < listed().length }
        }
        return details[/chat_conversations\/([^?]+)/.exec(url)![1]!]
      },
      getBytes: async (url) => {
        calls.push(url)
        if (url.includes('img-gone')) throw new Error('claude.ai answered HTTP 404')
        return url.includes('img-1') ? { bytes: Buffer.from('png-bytes'), type: 'image/png' } : { bytes: Buffer.from('jpeg-bytes'), type: 'image/jpeg; charset=binary' }
      },
    })
  })
  afterAll(async () => (await import('./lib/ai/claudeWeb.ts')).setClaudeWeb(null))

  const claudeSource = async () => (await req<{ sources: ChatSourceInfo[] }>('GET', '/api/sources')).sources.find((s) => s.source === 'claude-chat')!

  it('syncs every conversation, updating the one imported from the export', async () => {
    expect((await claudeSource()).connected).toBe(true)
    const report = (await scan())['claude-chat']!
    expect(report).toMatchObject({ created: 1, updated: 1 })
    expect(report.errors).toEqual([
      'Battery pack layout: image not downloaded: gone.png: claude.ai answered HTTP 404',
      'Broken: unexpected answer: no chat_messages (claude.ai’s API may have changed)',
    ])
    // The session cookie goes to claude.ai only: an image elsewhere is fetched from claude.ai's file path.
    expect(calls.filter((c) => c.includes('/files/'))).toEqual(['/api/org-1/files/img-1/preview', '/api/org-1/files/img-2/preview', '/api/org-1/files/img-gone/preview'])
    expect(detailCalls()).toBe(3)

    const chats = await chatList('?source=claude-chat')
    expect(chats.map((c) => [c.title, c.turns])).toEqual([
      ['Hinges', 1],
      ['Battery pack layout', 2],
    ])
    const conv1 = chats[1]!
    const chat = await req<ChatDTO>('GET', `/api/chats/${conv1.id}`)
    expect(prompts(chat)).toEqual(['Design a 20s6p pack', 'Add a BMS'])
    const bms = chat.messages.find((m) => m.text === 'Add a BMS')!
    expect(bms.attachments).toEqual([{ name: 'gone.png', meta: 'image' }])
    expect(bms.images).toEqual([expect.stringMatching(/\.png$/), expect.stringMatching(/\.jpg$/)])
    const img = await app.request(`/api/images/${bms.images![1]}`)
    expect([img.headers.get('content-type'), await img.text()]).toEqual(['image/jpeg', 'jpeg-bytes'])
    expect(chat.meta.model).toBe('claude-opus-5-5')
    expect(chat.messages.at(-1)!.text).toBe('**Artifact: BMS · Markdown**\n\n```markdown\n# BMS\n```')
  })

  it('fetches nothing unchanged on rescan, and the older export does not win back', async () => {
    calls.length = 0
    const report = (await scan())['claude-chat']!
    expect(report).toMatchObject({ created: 0, updated: 0 })
    expect(detailCalls()).toBe(1) // only the broken one, which never imported
    expect((await chatList()).find((c) => c.id === 'claude-chat:conv-1')!.turns).toBe(2)
  })

  it('refetches a conversation claude.ai changed', async () => {
    const c2 = details['conv-2'] as { updated_at: string; chat_messages: object[] }
    c2.updated_at = iso(day + 90)
    c2.chat_messages.push(msg('n3', 'n2', 'human', [{ type: 'text', text: 'And screws?' }], 90))
    ;(details['conv-2'] as { current_leaf_message_uuid?: string }).current_leaf_message_uuid = 'n3'
    calls.length = 0
    expect((await scan())['claude-chat']).toMatchObject({ updated: 1 })
    expect((await chatList()).find((c) => c.id === 'claude-chat:conv-2')!.turns).toBe(2)
  })

  it('downloads an image once, retrying only the ones that failed', async () => {
    ;(details['conv-1'] as { updated_at: string }).updated_at = iso(day + 40)
    calls.length = 0
    await scan()
    expect(calls.filter((c) => c.includes('/files/'))).toEqual(['/api/org-1/files/img-gone/preview'])
  })

  it('reports an expired session, and nothing when signed out', async () => {
    expired = true
    expect((await scan())['claude-chat']!.errors).toContain('claude.ai: claude.ai refused Logtracker’s session: connect claude.ai again in Logtracker (Digital → AI)')
    expired = false
    org = null
    expect((await claudeSource()).connected).toBe(false)
    calls.length = 0
    await scan()
    expect(calls).toEqual([])
  })
})

describe('claude.ai through Logtracker', () => {
  // A fake Logtracker: polls the relay and answers from a fake claude.ai, as electron/claudeWeb.ts does there.
  const fetched: string[] = []
  let signedIn = true
  let running = false
  const t = iso(5 * 24 * 60)
  const claude = (p: string): { status: number; type?: string; body?: Buffer | object } => {
    if (!signedIn) return { status: 401, body: { error: 'unauthorized' } }
    if (p === '/api/organizations') return { status: 200, body: [{ uuid: 'org-r', capabilities: ['chat'] }] }
    if (p.startsWith('/api/organizations/org-r/chat_conversations?')) return { status: 200, body: [{ uuid: 'conv-r', name: 'Relayed chat', updated_at: t }] }
    if (p.startsWith('/api/organizations/org-r/chat_conversations/conv-r?'))
      return {
        status: 200,
        body: {
          uuid: 'conv-r',
          name: 'Relayed chat',
          created_at: t,
          updated_at: t,
          chat_messages: [
            { uuid: 'r1', sender: 'human', created_at: t, content: [{ type: 'text', text: 'What is in this photo?' }], files: [{ file_kind: 'image', uuid: 'img-r', file_name: 'photo.png' }] },
            { uuid: 'r2', parent_message_uuid: 'r1', sender: 'assistant', created_at: t, content: [{ type: 'text', text: 'A hinge.' }] },
          ],
        },
      }
    if (p === '/api/org-r/files/img-r/preview') return { status: 200, type: 'image/png', body: Buffer.from('relayed-png') }
    return { status: 404, body: {} }
  }
  async function logtracker() {
    while (running) {
      const { requests } = await req<{ requests: { id: string; path: string; kind: string }[] }>('GET', '/api/claude-relay/next?wait=0.2')
      for (const r of requests) {
        fetched.push(r.path)
        const a = claude(r.path)
        const body = Buffer.isBuffer(a.body) ? a.body : Buffer.from(JSON.stringify(a.body))
        await req('POST', '/api/claude-relay/result', { id: r.id, status: a.status, type: a.type ?? 'application/json', body: body.toString('base64') })
      }
    }
  }
  let loop: Promise<void> | undefined

  beforeAll(async () => (await import('./lib/ai/claudeWeb.ts')).setClaudeWeb(undefined))
  afterAll(async () => {
    running = false
    await loop
    ;(await import('./lib/ai/claudeWeb.ts')).setClaudeWeb(null)
  })

  const claudeSource = async () => (await req<{ sources: ChatSourceInfo[] }>('GET', '/api/sources')).sources.find((s) => s.source === 'claude-chat')!

  it('is not connected before Logtracker polls', async () => {
    expect((await claudeSource()).connected).toBeUndefined()
  })

  it('syncs chats and images through Logtracker’s session', async () => {
    running = true
    loop = logtracker()
    expect((await claudeSource()).connected).toBe(true)
    expect((await scan())['claude-chat']).toMatchObject({ created: 1, errors: [] })
    expect(fetched).toContain('/api/org-r/files/img-r/preview')
    const chat = await req<ChatDTO>('GET', '/api/chats/claude-chat:conv-r')
    expect(chat.messages[0]).toMatchObject({ text: 'What is in this photo?', images: [expect.stringMatching(/\.png$/)] })
    expect(await (await app.request(`/api/images/${chat.messages[0]!.images![0]}`)).text()).toBe('relayed-png')
  })

  it('reports a session claude.ai refuses', async () => {
    signedIn = false
    const { claudeWebConnected } = await import('./lib/ai/claudeWeb.ts')
    // The organization is remembered while connected; a refused request shows in the scan.
    expect((await scan())['claude-chat']!.errors.join()).toMatch(/refused Logtracker’s session/)
    expect(await claudeWebConnected()).toBe(false)
    signedIn = true
  })

  it('answers at once when Logtracker is gone', async () => {
    running = false
    await loop
    const { relayFetch } = await import('./lib/ai/claudeRelay.ts')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 120_000)
    await expect(relayFetch('/api/organizations', 'json')).rejects.toThrow(/isn’t connected/)
    vi.useRealTimers()
  })
})
