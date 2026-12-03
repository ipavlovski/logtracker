// The chats of the four AI apps, as the parsers make them. Shared by the desktop app (Digital › AI keeps each chat's
// prompts) and ai-lib (which keeps the transcripts). A chat's id in both is `source:externalId`.

/** The four AIs whose chats are read. */
export const CHAT_SOURCES = ['claude-chat', 'claude-code', 'gemini-chat', 'gemini-code'] as const
export type ChatSource = (typeof CHAT_SOURCES)[number]

export const SOURCE_LABEL: Record<ChatSource, string> = {
  'claude-chat': 'Claude',
  'claude-code': 'Claude Code',
  'gemini-chat': 'Gemini',
  'gemini-code': 'Antigravity',
}

export const isChatSource = (v: unknown): v is ChatSource => typeof v === 'string' && (CHAT_SOURCES as readonly string[]).includes(v)

export interface ChatTool {
  name: string
  /** Short description of the call (command, file, query…). */
  summary: string
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  /** Markdown. */
  text: string
  /** Epoch ms, when the source records it. */
  ts: number | null
  tools?: ChatTool[]
  /** Files sent with a prompt. */
  attachments?: ChatAttachment[]
  /** Images pasted into a prompt: the names the app stored them under (ai-lib serves them at /api/images/<name>). */
  images?: string[]
}

export interface ChatAttachment {
  name: string
  /** Kind, type, size or pages, e.g. "document · 3 pages". */
  meta?: string
  /** Text the AI app extracted from the file (.md, .docx, .txt…). */
  text?: string
}

export interface ImportCounts {
  found: number
  created: number
  updated: number
  unchanged: number
  errors: string[]
}

export type ImportReport = Partial<Record<ChatSource, ImportCounts>>

export interface ChatSourceInfo {
  source: ChatSource
  /** Locations scanned automatically (existing ones only). */
  paths: string[]
  /** How to get chats from this source into the app. */
  hint: string
  /** Signed in for live sync (claude.ai); absent when the source has no live sync. */
  connected?: boolean
}
