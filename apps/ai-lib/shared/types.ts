// What the server, the page and the MCP server exchange.

/** The four AIs whose chats are kept. */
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
  /** Images pasted into a prompt: file names served at /api/images/<name>. */
  images?: string[]
}

export interface ChatAttachment {
  name: string
  /** Kind, type, size or pages, e.g. "document · 3 pages". */
  meta?: string
  /** Text the AI app extracted from the file (.md, .docx, .txt…). */
  text?: string
}

export interface ChatSummary {
  id: string
  source: ChatSource
  title: string
  startedAt: number
  updatedAt: number
  /** Number of user prompts. */
  turns: number
  /** Local day the chat started (YYYY-MM-DD). */
  date: string
}

export interface ChatDTO extends ChatSummary {
  messages: ChatMessage[]
  meta: Record<string, string>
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
  /** How to get chats from this source into the library. */
  hint: string
  /** Signed in for live sync (claude.ai); absent when the source has no live sync. */
  connected?: boolean
}

/** A count for one day (heatmaps). */
export interface DayCount {
  date: string
  count: number
}

/** The settings as the page sees them: the claude.ai session key only as its last characters. */
export interface SettingsDTO {
  /** Scan every source in the background every few minutes. */
  autoScan: boolean
  claudeSessionKey: string | null
}
