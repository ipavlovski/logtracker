import { readFileSync } from 'node:fs'
import type { ParsedChat } from '@logtracker/ai-sources/chat.ts'
import { isClaudeExport, parseClaudeExport } from '@logtracker/ai-sources/claudeConversation.ts'
import { isGeminiActivity, parseGeminiActivity } from '@logtracker/ai-sources/geminiTakeout.ts'
import { isZip, withZip } from '../zip.ts'

// Reading an uploaded Claude data export or Gemini Takeout (a zip, or the JSON inside). Nothing here touches the app's
// databases, so it runs in the jobs worker (server/lib/jobs/): an export is one JSON file with every conversation.

export interface ParsedUpload {
  chats: ParsedChat[]
  /** Said to the user as they are, under Gemini (the only source with a wrong-format export). */
  geminiErrors: string[]
  /** False when nothing in the file was a known export. */
  recognized: boolean
}

function readJson(text: string, out: ParsedUpload): boolean {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return false
  }
  if (isClaudeExport(data)) out.chats.push(...parseClaudeExport(data))
  else if (isGeminiActivity(data)) out.chats.push(...parseGeminiActivity(data))
  else return false
  return true
}

/** `source` is the file's bytes (an upload) or its path (a file in the exports folder, read here). */
export function parseAiUpload(name: string, source: Uint8Array | string): ParsedUpload {
  const out: ParsedUpload = { chats: [], geminiErrors: [], recognized: false }
  const buf = typeof source === 'string' ? null : Buffer.from(source.buffer, source.byteOffset, source.byteLength)
  // A path is a zip unless it is named .json: zips are read member by member, never whole (Takeouts run to GBs).
  if (typeof source === 'string' ? source.endsWith('.json') : !isZip(buf!)) {
    out.recognized = readJson(buf ? buf.toString('utf8') : readFileSync(source as string, 'utf8'), out)
    return out
  }
  withZip(buf ?? (source as string), (members) => {
    for (const m of members) {
      const base = m.name.split('/').at(-1)!
      if (base === 'conversations.json' || (/MyActivity\.json$/i.test(m.name) && /gemini/i.test(m.name))) {
        out.recognized = true
        readJson(m.read().toString('utf8'), out)
      } else if (/MyActivity\.html$/i.test(m.name) && /gemini/i.test(m.name)) {
        out.recognized = true
        out.geminiErrors.push(`${name}: Takeout was exported as HTML; export “My Activity” again with format JSON`)
      }
    }
  })
  return out
}
