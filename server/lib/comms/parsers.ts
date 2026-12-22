import { closeSync, openSync, readSync } from 'node:fs'
import type { Channel } from '../../../shared/types.ts'

// Readers for the exports Communications imports. Each returns messages in both directions; the tab leads with the
// outgoing ones (what was written, texted or called).
//
// - SMS Backup & Restore (Android) XML: <sms> (type 2 = sent), <mms> (msg_box 2 = sent: picture, group and RCS
//   messages; their text parts are kept, a picture is named) and <call> (type 2 = outgoing) elements.
// - WhatsApp "Export chat" .txt: one line per message, "date, time - Name: text" (Android) or "[date, time] Name: text"
//   (iPhone); the chat's other side comes from the file name ("WhatsApp Chat with Sam.txt").
// - mbox (Gmail Takeout): headers, plus the start of the body (the plain-text part of a multipart message, or its
//   HTML part as text; base64 and quoted-printable decoded); sent when From is one of your addresses.

/** A file's messages, or why it can't be imported (said to the user as it is). */
export type ParsedFile = { messages: ParsedMessage[] } | { refused: string }

const CHUNK = 4 * 1024 * 1024

function* slices(data: Uint8Array): Generator<Uint8Array> {
  for (let i = 0; i < data.length; i += CHUNK) yield data.subarray(i, i + CHUNK)
}

/** A file's bytes, a few megabytes at a time. */
function* fileChunks(file: string): Generator<Uint8Array> {
  const fd = openSync(file, 'r')
  try {
    for (;;) {
      const buf = Buffer.allocUnsafe(CHUNK)
      const n = readSync(fd, buf, 0, CHUNK, null)
      if (n <= 0) return
      yield buf.subarray(0, n)
    }
  } finally {
    closeSync(fd)
  }
}

/** An uploaded backup or export, told apart by its name and contents. `me` tells sent from received. */
export const parseCommsFile = (name: string, data: Uint8Array, me: { names: string[]; emails: string[] }): ParsedFile => parseCommsChunks(name, slices(data), me)

/** The same for a file on disk, which is read as it goes: a backup of any size, never held in memory whole. */
export const parseCommsPath = (name: string, file: string, me: { names: string[]; emails: string[] }): ParsedFile => parseCommsChunks(name, fileChunks(file), me)

/**
 * Reads a backup or export piece by piece. Mail (mbox) and SMS backups run to gigabytes, more than one string can
 * hold, so each message is read as soon as the whole of it has come; a WhatsApp chat is small and read at once.
 */
export function parseCommsChunks(name: string, chunks: Iterable<Uint8Array>, me: { names: string[]; emails: string[] }): ParsedFile {
  const decoder = new TextDecoder()
  const it = chunks[Symbol.iterator]()
  // Enough of the start to tell what the file is.
  let head = ''
  for (let n = it.next(); !n.done; n = it.next()) {
    head += decoder.decode(n.value, { stream: true })
    if (head.length >= 4000) break
  }
  /** The text from the start, then piece by piece. */
  function* text(): Generator<string> {
    yield head
    for (let n = it.next(); !n.done; n = it.next()) yield decoder.decode(n.value, { stream: true })
    yield decoder.decode()
  }
  if (/<smses|<calls|<sms\s|<mms\s|<call\s/.test(head.slice(0, 4000))) {
    const out: ParsedMessage[] = []
    let buf = ''
    for (const t of text()) {
      buf += t
      const r = smsElements(buf)
      out.push(...r.messages)
      buf = buf.slice(r.end)
    }
    return { messages: out.sort((x, y) => x.at - y.at) }
  }
  if (/\.mbox$/i.test(name) || /^From \S+/.test(head)) {
    if (!me.emails.length) return { refused: 'Set your email addresses in Communications → Settings first, so sent mail can be told apart' }
    const mine = new Set(me.emails.map((a) => a.toLowerCase()))
    const out: ParsedMessage[] = []
    let buf = ''
    const take = (raw: string) => {
      const m = raw.trim() ? parseMail(raw, mine) : null
      if (m) out.push(m)
    }
    for (const t of text()) {
      buf += t
      // Whole messages end at the next "From " line; the last piece is still coming.
      const parts = buf.split(MBOX_FROM)
      buf = parts.pop()!
      parts.forEach(take)
    }
    take(buf)
    return { messages: out }
  }
  if (/\.txt$/i.test(name)) {
    if (!me.names.length) return { refused: 'Set your WhatsApp name in Communications → Settings first, so your messages can be told apart' }
    const messages = parseWhatsApp([...text()].join(''), name, me.names)
    return messages.length ? { messages } : { refused: `${name}: no WhatsApp messages found` }
  }
  return { refused: `${name}: not an SMS Backup & Restore XML, a WhatsApp chat export (.txt) or an mbox file` }
}

export interface ParsedMessage {
  channel: Channel
  direction: 'out' | 'in'
  counterpart: string
  subject: string
  snippet: string
  at: number
  durationS: number | null
}

const SNIPPET = 280

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decodeXml = (s: string) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e] ?? m)))

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of tag.matchAll(/([\w:-]+)="([^"]*)"/g)) out[m[1]!] = decodeXml(m[2]!)
  return out
}

const who = (a: Record<string, string>, key: string) => (a.contact_name && a.contact_name !== '(Unknown)' ? `${a.contact_name} (${a[key]})` : (a[key] ?? ''))

export const parseSmsBackup = (xml: string): ParsedMessage[] => smsElements(xml).messages.sort((x, y) => x.at - y.at)

/** The texts, calls and picture messages that are whole in `xml`, and where the last of them ends. */
function smsElements(xml: string): { messages: ParsedMessage[]; end: number } {
  const out: ParsedMessage[] = []
  let end = 0
  for (const m of xml.matchAll(/<(sms|call)\s[^>]*?\/?>|<mms\s[^>]*>[\s\S]*?<\/mms>/g)) {
    end = m.index + m[0].length
    if (!m[1]) {
      const mms = parseMms(m[0])
      if (mms) out.push(mms)
      continue
    }
    const a = attrs(m[0])
    const at = Number(a.date)
    if (!Number.isFinite(at)) continue
    if (m[1] === 'sms') out.push({ channel: 'sms', direction: a.type === '2' ? 'out' : 'in', counterpart: who(a, 'address'), subject: '', snippet: (a.body ?? '').slice(0, SNIPPET), at, durationS: null })
    else {
      // 1 incoming, 2 outgoing, 3 missed, 5 rejected, 6 blocked.
      const kind = { '1': 'incoming', '2': 'outgoing', '3': 'missed', '5': 'rejected', '6': 'blocked' }[a.type ?? ''] ?? 'call'
      out.push({ channel: 'call', direction: a.type === '2' ? 'out' : 'in', counterpart: who(a, 'number'), subject: kind, snippet: '', at, durationS: Number(a.duration) || 0 })
    }
  }
  return { messages: out, end }
}

/** One <mms>…</mms>: its text parts joined, what else it carried named ("[image]"); `address` lists a group with "~". */
function parseMms(block: string): ParsedMessage | null {
  const a = attrs(block.slice(0, block.indexOf('>') + 1))
  const at = Number(a.date)
  if (!Number.isFinite(at)) return null
  const text: string[] = []
  const other = new Set<string>()
  for (const p of block.matchAll(/<part\s[^>]*?\/?>/g)) {
    const part = attrs(p[0])
    const type = part.ct ?? ''
    if (type === 'text/plain') part.text && part.text !== 'null' && text.push(part.text)
    else if (type && type !== 'application/smil') other.add(`[${type.split('/')[0]}]`)
  }
  const snippet = [...text, ...other].join(' ').replace(/\s+/g, ' ').trim()
  const address = (a.address ?? '').split('~').join(', ')
  return { channel: 'sms', direction: a.msg_box === '2' ? 'out' : 'in', counterpart: who({ ...a, address }, 'address'), subject: '', snippet: snippet.slice(0, SNIPPET), at, durationS: null }
}

const WA_DATE = /^\[?\d{1,4}[./-]\d{1,2}[./-]\d{1,4},?\s+\d{1,2}:\d{2}/
const WA_LINE = /^\[?(\d{1,4}[./-]\d{1,2}[./-]\d{1,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?)\s*([AaPp]\.?\s?[Mm]\.?)?\]?\s*(?:-\s*)?([^:]+?):\s(.*)$/

function waTime(date: string, time: string, ampm: string | undefined, dayFirst: boolean): number {
  const p = date.split(/[./-]/).map(Number) as [number, number, number]
  let [y, mo, d] = p[0] > 999 ? [p[0], p[1], p[2]] : dayFirst ? [p[2], p[1], p[0]] : [p[2], p[0], p[1]]
  if (y < 100) y += 2000
  const [hh, mm, ss = 0] = time.split(':').map(Number) as [number, number, number?]
  let h = hh
  if (ampm) {
    const pm = /p/i.test(ampm)
    if (pm && h < 12) h += 12
    if (!pm && h === 12) h = 0
  }
  return new Date(y, mo - 1, d, h, mm, ss).getTime()
}

/** `me` is the name WhatsApp shows for your own messages (as in the export). */
export function parseWhatsApp(text: string, fileName: string, me: string[]): ParsedMessage[] {
  const chat = /WhatsApp Chat (?:with|-)\s*(.+?)(?:\.txt)?$/i.exec(fileName)?.[1]?.trim() ?? fileName.replace(/\.txt$/i, '')
  const lines = text.replace(/‎| /g, ' ').split(/\r?\n/)
  // Day first when a first number over 12 shows up anywhere.
  const dayFirst = lines.some((l) => {
    const m = WA_LINE.exec(l)
    return !!m && Number(m[1]!.split(/[./-]/)[0]) > 12 && m[1]!.split(/[./-]/)[0]!.length <= 2
  })
  const mine = new Set(me.map((n) => n.trim().toLowerCase()).filter(Boolean))
  const out: ParsedMessage[] = []
  for (const line of lines) {
    const m = WA_LINE.exec(line)
    if (!m) {
      // A system line ("Messages are end-to-end encrypted", "Sam joined") has a date but no sender: skipped.
      if (WA_DATE.test(line)) continue
      // A message's next line.
      const last = out.at(-1)
      if (last && line.trim() && last.snippet.length < SNIPPET) last.snippet = `${last.snippet}\n${line}`.slice(0, SNIPPET)
      continue
    }
    const [, date, time, ampm, sender, body] = m
    const out_ = mine.has(sender!.trim().toLowerCase())
    out.push({ channel: 'whatsapp', direction: out_ ? 'out' : 'in', counterpart: out_ ? chat : sender!.trim(), subject: '', snippet: body!.slice(0, SNIPPET), at: waTime(date!, time!, ampm, dayFirst), durationS: null })
  }
  return out
}

/** Decodes RFC 2047 encoded words in a header ("=?UTF-8?B?…?="), in their own charset. */
function decodeHeader(v: string): string {
  // White space between two encoded words is not part of the text.
  return v.replace(/(\?=)\s+(=\?)/g, '$1$2').replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_m, charset: string, enc: string, data: string) => {
    try {
      const bytes = enc.toUpperCase() === 'B' ? Buffer.from(data, 'base64') : Buffer.from(data.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (_x, h: string) => String.fromCharCode(parseInt(h, 16))), 'latin1')
      return new TextDecoder(charset).decode(bytes)
    } catch {
      return data
    }
  })
}

const addresses = (v: string) => [...v.matchAll(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g)].map((m) => m[0].toLowerCase())

const header = (head: string, name: string) => new RegExp(`^${name}:\\s*(.*)$`, 'im').exec(head)?.[1]?.trim() ?? ''

// Enough of a part to fill a snippet, whatever its encoding inflates it by.
const BODY_BYTES = 16_000

function decodeBytes(body: string, encoding: string): Uint8Array {
  const enc = encoding.toLowerCase()
  if (enc === 'base64') {
    // Cut on a group of four when it is cut at all; Buffer reads an unpadded end as it is.
    return Buffer.from(body.replace(/[^A-Za-z0-9+/]/g, '').slice(0, BODY_BYTES), 'base64')
  }
  const text = body.slice(0, BODY_BYTES)
  if (enc === 'quoted-printable') {
    const bytes: number[] = []
    const t = text.replace(/=\r?\n/g, '')
    for (let i = 0; i < t.length; i++) {
      const hex = t[i] === '=' ? t.slice(i + 1, i + 3) : ''
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) bytes.push(parseInt(hex, 16)), (i += 2)
      else {
        // The file was read as UTF-8 already: a character past ASCII goes back to its bytes.
        const code = t.charCodeAt(i)
        if (code < 0x80) bytes.push(code)
        else bytes.push(...Buffer.from(t[i]!, 'utf8'))
      }
    }
    return Uint8Array.from(bytes)
  }
  return Buffer.from(text, 'utf8')
}

function decodeText(bytes: Uint8Array, charset: string): string {
  try {
    return new TextDecoder(charset || 'utf-8').decode(bytes)
  } catch {
    return new TextDecoder().decode(bytes)
  }
}

const HTML_ENTITIES: Record<string, string> = { ...ENTITIES, nbsp: ' ' }
const htmlToText = (html: string) =>
  html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*(>|$)/g, ' ')
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint((e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) || 32) : (HTML_ENTITIES[e] ?? m)))

/**
 * The readable start of a message: its own body when that is text, otherwise the first plain-text part inside it
 * (failing that, the first HTML part, as text). `head` has folded lines joined.
 */
export function bodyText(head: string, body: string, depth = 0): string {
  const type = header(head, 'content-type') || 'text/plain'
  const boundary = /boundary="?([^";]+)"?/i.exec(type)?.[1]
  if (/^multipart\//i.test(type) && boundary && depth < 4) {
    let html = ''
    for (const part of body.split(`--${boundary}`).slice(1)) {
      if (part.startsWith('--')) break
      const split = part.search(/\r?\n\r?\n/)
      if (split < 0) continue
      const partHead = part.slice(0, split).replace(/\r?\n[ \t]+/g, ' ')
      if (/^content-disposition:\s*attachment/im.test(partHead)) continue
      const partType = header(partHead, 'content-type') || 'text/plain'
      if (!/^(text|multipart)\//i.test(partType)) continue
      const text = bodyText(partHead, part.slice(split), depth + 1)
      if (!text) continue
      if (!/^text\/html/i.test(partType)) return text
      html ||= text
    }
    return html
  }
  if (!/^text\//i.test(type)) return ''
  const text = decodeText(decodeBytes(body, header(head, 'content-transfer-encoding')), /charset="?([^";\s]+)"?/i.exec(type)?.[1] ?? '')
  return (/^text\/html/i.test(type) ? htmlToText(text) : text.replace(/^>From /gm, 'From ')).replace(/\s+/g, ' ').trim()
}

const MBOX_FROM = /^From [^\n]*\n/m

/** `myAddresses`: the addresses you send from; a message from one of them is outgoing. */
export function parseMbox(text: string, myAddresses: string[]): ParsedMessage[] {
  const mine = new Set(myAddresses.map((a) => a.toLowerCase()))
  return text.split(MBOX_FROM).flatMap((raw) => (raw.trim() ? (parseMail(raw, mine) ?? []) : []))
}

/** One message of an mbox (without its "From " line), or null when it has no readable date. */
function parseMail(raw: string, mine: Set<string>): ParsedMessage | null {
  const split = raw.search(/\r?\n\r?\n/)
  const head = (split < 0 ? raw : raw.slice(0, split)).replace(/\r?\n[ \t]+/g, ' ')
  const headers = new Map<string, string>()
  for (const line of head.split(/\r?\n/)) {
    const i = line.indexOf(':')
    if (i > 0 && !headers.has(line.slice(0, i).toLowerCase())) headers.set(line.slice(0, i).toLowerCase(), decodeHeader(line.slice(i + 1).trim()))
  }
  const at = Date.parse(headers.get('date') ?? '')
  if (!Number.isFinite(at)) return null
  const from = headers.get('from') ?? ''
  const sent = addresses(from).some((a) => mine.has(a))
  const body = split < 0 ? '' : bodyText(head, raw.slice(split))
  return { channel: 'email', direction: sent ? 'out' : 'in', counterpart: sent ? (headers.get('to') ?? '') : from, subject: headers.get('subject') ?? '', snippet: body.slice(0, SNIPPET), at, durationS: null }
}
