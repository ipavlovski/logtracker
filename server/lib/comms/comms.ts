import { createHash } from 'node:crypto'
import { createWriteStream, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { and, asc, desc, eq, gte, inArray, like, lt, notLike, or, sql } from 'drizzle-orm'
import { newId } from '../../../shared/id.ts'
import type { Channel, CommsImportResult, ContactDTO, MessageDTO, PersonDTO } from '../../../shared/types.ts'
import { db } from '../../db/client.ts'
import { messages } from '../../db/schema.ts'
import { getIdentity, getSetting, setSetting } from '../settings.ts'
import { noUndo } from '../undo.ts'
import type { Tagged } from '../../../shared/taxonomy.ts'
import { applyRulesToNew, dropItems, tagged, taggedOne, tagNew, untagged } from '../taxonomy.ts'
import { bad, notFound } from '../validate.ts'
import { runJob } from '../jobs/run.ts'
import { newBatchId, recordBatch } from '../batches.ts'
import type { ParsedMessage } from './parsers.ts'
import { contactNames, contactOf } from './contacts.ts'

// Communications: messages and calls imported from backups and exports, plus ones logged by hand.

type Row = typeof messages.$inferSelect
const toDTO = ({ importHash: _h, batchId: _b, ...r }: Row & Tagged, names: Map<string, string> = contactNames()): MessageDTO => ({ ...r, contact: names.get(r.counterpart) ?? null })

/** The address inside "Sam (+1 555-1234)", or the whole thing; phone numbers without their spacing. */
function addressOf(counterpart: string): string {
  const a = (/\(([^()]*)\)\s*$/.exec(counterpart)?.[1] ?? counterpart).trim().toLowerCase()
  return /^[+\d][\d\s\-().]*$/.test(a) ? a.replace(/[^+\d]/g, '') : a
}

const emails = (v: string) => [...v.matchAll(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g)].map((m) => m[0].toLowerCase()).sort()

type Keyed = Pick<Row, 'channel' | 'direction' | 'counterpart' | 'subject' | 'snippet' | 'at' | 'durationS'>

/**
 * What makes a message itself whichever backup it comes from: the channel, the time, the number or address (not the
 * contact's name, which changes when a contact is renamed) and what was said.
 */
export function messageKey(m: Keyed): string {
  if (m.channel === 'email') return `email|${m.direction}|${m.at}|${emails(m.counterpart).join(',') || m.counterpart}|${m.subject}`
  if (m.channel === 'call') return `call|${m.direction}|${m.at}|${addressOf(m.counterpart)}|${m.durationS ?? 0}`
  if (m.channel === 'sms') return `sms|${m.direction}|${m.at}|${addressOf(m.counterpart)}|${m.snippet}`
  return `${m.channel}|${m.direction}|${m.at}|${m.counterpart}|${m.snippet}`
}

/** A hash per message, in order: the nth with the same key gets its own (WhatsApp times are to the minute). */
export function messageHashes(list: Keyed[]): string[] {
  const seen = new Map<string, number>()
  return list.map((m) => {
    const key = messageKey(m)
    const n = (seen.get(key) ?? 0) + 1
    seen.set(key, n)
    return createHash('sha256').update(`v2|${key}|${n}`).digest('hex').slice(0, 32)
  })
}

/** Adds the messages not imported before; `batch`: the import they come with (lib/batches.ts). */
export function addMessages(list: ParsedMessage[], batch?: { id: string; name: string }): CommsImportResult {
  const hashes = messageHashes(list)
  const have = new Set<string>()
  for (let i = 0; i < hashes.length; i += 500)
    for (const r of db.select({ h: messages.importHash }).from(messages).where(inArray(messages.importHash, hashes.slice(i, i + 500))).all()) have.add(r.h)
  let added = 0
  db.transaction(() => {
    list.forEach((m, i) => {
      if (have.has(hashes[i]!)) return
      have.add(hashes[i]!)
      db.insert(messages).values({ id: newId(), ...m, importHash: hashes[i]!, batchId: batch?.id ?? null }).run()
      added++
    })
  })
  if (added) applyRulesToNew('message')
  if (batch) recordBatch(batch.id, 'comms', batch.name, added)
  return { added, duplicates: list.length - added, errors: [] }
}

const HASH_VERSION = 2

/**
 * Once: gives the messages imported before their hashes as they are made now. The old ones took in the contact's name
 * and so re-imported a whole backup after a contact was renamed; texts and calls that are in twice for that reason
 * (same number, time and text under two names) are brought back to one, the one under the newer name.
 */
export function rehashMessages(): { rehashed: number; merged: number } {
  if (getSetting('comms.hash', 1) >= HASH_VERSION) return { rehashed: 0, merged: 0 }
  const rows = db.select().from(messages).where(notLike(messages.importHash, 'manual:%')).orderBy(asc(messages.at), sql`rowid`).all()
  // Under a newer name: the later row with the same key and other words for who it was.
  const lastByKey = new Map<string, Row>()
  const gone: string[] = []
  const kept: Row[] = []
  for (const r of rows) {
    const key = messageKey(r)
    const prev = lastByKey.get(key)
    if (prev && (r.channel === 'sms' || r.channel === 'call') && prev.counterpart !== r.counterpart) {
      gone.push(prev.id)
      kept.splice(kept.indexOf(prev), 1)
    }
    lastByKey.set(key, r)
    kept.push(r)
  }
  const hashes = messageHashes(kept)
  noUndo(() =>
    db.transaction(() => {
      for (let i = 0; i < gone.length; i += 500) db.delete(messages).where(inArray(messages.id, gone.slice(i, i + 500))).run()
      // Out of the way first: a new hash may be another row's old one.
      db.update(messages).set({ importHash: sql`'old:' || ${messages.id}` }).where(notLike(messages.importHash, 'manual:%')).run()
      kept.forEach((r, i) => db.update(messages).set({ importHash: hashes[i]! }).where(eq(messages.id, r.id)).run())
      setSetting('comms.hash', HASH_VERSION)
    }),
  )
  if (gone.length) dropItems('message', gone)
  return { rehashed: kept.length, merged: gone.length }
}

/** An uploaded backup or export, told apart by its name and contents; read in the jobs worker, added here. */
export async function importFile(name: string, data: Uint8Array): Promise<CommsImportResult> {
  const r = await runJob('parseComms', name, data, getIdentity())
  if ('refused' in r) bad(r.refused)
  return addMessages(r.messages, { id: newBatchId(), name })
}

/**
 * An uploaded backup: written to a file of its own first and read from there piece by piece, so a mailbox of
 * gigabytes is never in memory whole (as a string it could not be).
 */
export async function importUpload(file: File): Promise<CommsImportResult> {
  const dir = mkdtempSync(path.join(tmpdir(), 'logtracker-import-'))
  const tmp = path.join(dir, 'upload')
  try {
    await pipeline(Readable.fromWeb(file.stream() as import('node:stream/web').ReadableStream), createWriteStream(tmp))
    const r = await runJob('parseCommsPath', file.name, tmp, getIdentity())
    if ('refused' in r) bad(r.refused)
    return addMessages(r.messages, { id: newBatchId(), name: file.name })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export interface MessageQuery {
  from: number
  to: number
  direction?: 'out' | 'in'
  channel?: Channel
  q?: string
  /** One person only: a counterpart, exactly, and with it everything else of the contact it was put in. */
  who?: string
}

/** The newest `limit` messages that match, whether there are more, and, asked for one person, their contact. */
export function listMessages({ from, to, direction, channel, q, who }: MessageQuery, limit = 500): { messages: MessageDTO[]; more: boolean; contact: ContactDTO | null } {
  const text = q ? `%${q}%` : undefined
  const contact = who ? contactOf(who) : null
  const names = contactNames()
  // A search finds a person by the name their contact goes by too.
  const named = text ? [...names].filter(([, name]) => name.toLowerCase().includes(q!.toLowerCase())).map(([identity]) => identity) : []
  const rows = db
    .select()
    .from(messages)
    .where(
      and(
        gte(messages.at, from),
        lt(messages.at, to),
        direction ? eq(messages.direction, direction) : undefined,
        channel ? eq(messages.channel, channel) : undefined,
        who ? (contact ? inArray(messages.counterpart, contact.identities) : eq(messages.counterpart, who)) : undefined,
        text ? or(like(messages.counterpart, text), like(messages.subject, text), like(messages.snippet, text), named.length ? inArray(messages.counterpart, named.slice(0, 500)) : undefined) : undefined,
      ),
    )
    .orderBy(desc(messages.at))
    .limit(limit + 1)
    .all()
  return { messages: tagged('message', rows.slice(0, limit)).map((r) => toDTO(r, names)), more: rows.length > limit, contact }
}

/** Who was written to, called or heard from in [from, to), a contact's identities as one: the most exchanged with first. */
export function listPeople(from: number, to: number, limit = 200): PersonDTO[] {
  return db.all<PersonDTO>(
    sql`SELECT coalesce(c.name, m.counterpart) AS name, min(m.counterpart) AS identity, c.id AS "contactId", count(DISTINCT m.counterpart) AS identities,
               sum(m.direction = 'out') AS "out", sum(m.direction = 'in') AS "in", max(m.at) AS last
        FROM messages m LEFT JOIN contact_identities ci ON ci.identity = m.counterpart LEFT JOIN contacts c ON c.id = ci.contact_id
        WHERE m.at >= ${from} AND m.at < ${to} AND m.counterpart <> ''
        GROUP BY coalesce('c:' || c.id, 'i:' || m.counterpart) ORDER BY count(*) DESC, last DESC LIMIT ${limit}`,
  )
}

/** A message or call logged by hand. */
export function logMessage(m: ParsedMessage & Partial<Tagged>): MessageDTO {
  const [cols, tags] = untagged(m)
  const row = { id: newId(), ...cols, importHash: `manual:${newId()}`, batchId: null }
  db.insert(messages).values(row).run()
  tagNew('message', row.id, tags)
  return toDTO(taggedOne('message', row))
}

export function deleteMessage(id: string) {
  db.select({ id: messages.id }).from(messages).where(eq(messages.id, id)).get() ?? notFound('message')
  db.delete(messages).where(eq(messages.id, id)).run()
  dropItems('message', [id])
}
