import { createHash } from 'node:crypto'
import { and, desc, eq, gte, inArray, like, lt, or } from 'drizzle-orm'
import { newId } from '../../../shared/id.ts'
import type { Channel, CommsImportResult, MessageDTO } from '../../../shared/types.ts'
import { db } from '../../db/client.ts'
import { messages } from '../../db/schema.ts'
import { getIdentity } from '../settings.ts'
import type { Tagged } from '../../../shared/taxonomy.ts'
import { applyRulesToNew, dropItems, tagged, taggedOne, tagNew, untagged } from '../taxonomy.ts'
import { bad, notFound } from '../validate.ts'
import { runJob } from '../jobs/run.ts'
import type { ParsedMessage } from './parsers.ts'

// Communications: messages and calls imported from backups and exports, plus ones logged by hand.

type Row = typeof messages.$inferSelect
const toDTO = ({ importHash: _h, ...r }: Row & Tagged): MessageDTO => r

const hashOf = (m: ParsedMessage) => createHash('sha256').update(`${m.channel}|${m.direction}|${m.at}|${m.counterpart}|${m.subject}|${m.snippet}`).digest('hex').slice(0, 32)

/** Adds the messages not imported before. */
export function addMessages(list: ParsedMessage[]): CommsImportResult {
  const hashes = list.map(hashOf)
  const have = new Set<string>()
  for (let i = 0; i < hashes.length; i += 500)
    for (const r of db.select({ h: messages.importHash }).from(messages).where(inArray(messages.importHash, hashes.slice(i, i + 500))).all()) have.add(r.h)
  let added = 0
  db.transaction(() => {
    list.forEach((m, i) => {
      if (have.has(hashes[i]!)) return
      have.add(hashes[i]!)
      db.insert(messages).values({ id: newId(), ...m, importHash: hashes[i]! }).run()
      added++
    })
  })
  if (added) applyRulesToNew('message')
  return { added, duplicates: list.length - added, errors: [] }
}

/** An uploaded backup or export, told apart by its name and contents; read in the jobs worker, added here. */
export async function importFile(name: string, data: Uint8Array): Promise<CommsImportResult> {
  const r = await runJob('parseComms', name, data, getIdentity())
  if ('refused' in r) bad(r.refused)
  return addMessages(r.messages)
}

export interface MessageQuery {
  from: number
  to: number
  direction?: 'out' | 'in'
  channel?: Channel
  q?: string
}

export function listMessages({ from, to, direction, channel, q }: MessageQuery, limit = 1000): MessageDTO[] {
  const text = q ? `%${q}%` : undefined
  const rows = db
    .select()
    .from(messages)
    .where(
      and(
        gte(messages.at, from),
        lt(messages.at, to),
        direction ? eq(messages.direction, direction) : undefined,
        channel ? eq(messages.channel, channel) : undefined,
        text ? or(like(messages.counterpart, text), like(messages.subject, text), like(messages.snippet, text)) : undefined,
      ),
    )
    .orderBy(desc(messages.at))
    .limit(limit)
    .all()
  return tagged('message', rows).map(toDTO)
}

/** A message or call logged by hand. */
export function logMessage(m: ParsedMessage & Partial<Tagged>): MessageDTO {
  const [cols, tags] = untagged(m)
  const row = { id: newId(), ...cols, importHash: `manual:${newId()}` }
  db.insert(messages).values(row).run()
  tagNew('message', row.id, tags)
  return toDTO(taggedOne('message', row))
}

export function deleteMessage(id: string) {
  db.select({ id: messages.id }).from(messages).where(eq(messages.id, id)).get() ?? notFound('message')
  db.delete(messages).where(eq(messages.id, id)).run()
  dropItems('message', [id])
}
