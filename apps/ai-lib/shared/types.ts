// What the server, the page and the MCP server exchange.

// The chats themselves, as the parsers make them (packages/ai-sources, shared with the desktop app's Digital tab).
export { CHAT_SOURCES, isChatSource, SOURCE_LABEL } from '@logtracker/ai-sources/types.ts'
export type { ChatAttachment, ChatMessage, ChatSource, ChatSourceInfo, ChatTool, ImportCounts, ImportReport } from '@logtracker/ai-sources/types.ts'
import type { ChatMessage, ChatSource } from '@logtracker/ai-sources/types.ts'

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

/** A count for one day (heatmaps). */
export interface DayCount {
  date: string
  count: number
}

export interface SettingsDTO {
  /** Scan every source in the background every few minutes. */
  autoScan: boolean
}
