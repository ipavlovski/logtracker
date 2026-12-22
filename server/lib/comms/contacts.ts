import { asc, eq, inArray } from 'drizzle-orm'
import { newId } from '../../../shared/id.ts'
import type { ContactDTO } from '../../../shared/types.ts'
import { db } from '../../db/client.ts'
import { contactIdentities, contacts } from '../../db/schema.ts'
import { bad, notFound } from '../validate.ts'

// People: a message names who it was with as it came ("Sam (+1 555 0100)", "sam@example.com", "Sam W"). A contact
// puts several of those under one name, so the people list counts them as one and a conversation shows them all.
// Messages are not changed: taking an identity out of a contact puts it back on its own.

export function listContacts(): ContactDTO[] {
  const by = new Map<string, string[]>()
  for (const r of db.select().from(contactIdentities).orderBy(asc(contactIdentities.identity)).all()) by.set(r.contactId, [...(by.get(r.contactId) ?? []), r.identity])
  return db
    .select()
    .from(contacts)
    .orderBy(asc(contacts.name))
    .all()
    .map((c) => ({ ...c, identities: by.get(c.id) ?? [] }))
}

const one = (id: string): ContactDTO => listContacts().find((c) => c.id === id) ?? notFound('contact')

/** The contact an identity belongs to, if it was put in one. */
export function contactOf(identity: string): ContactDTO | null {
  const r = db.select().from(contactIdentities).where(eq(contactIdentities.identity, identity)).get()
  return r ? one(r.contactId) : null
}

/** The name each identity goes by, for the ones in a contact. */
export function contactNames(): Map<string, string> {
  const names = new Map(db.select().from(contacts).all().map((c) => [c.id, c.name]))
  return new Map(db.select().from(contactIdentities).all().map((r) => [r.identity, names.get(r.contactId) ?? r.identity]))
}

/**
 * These identities are one person: they, and everything already merged with any of them, become one contact, under
 * `name` (or the name one of them already had, or the first identity).
 */
export function mergeContacts(identities: string[], name?: string): ContactDTO {
  const list = [...new Set(identities.map((s) => s.trim()).filter(Boolean))]
  if (!list.length) bad('Pick who to merge')
  return db.transaction(() => {
    const had = [...new Set(db.select().from(contactIdentities).where(inArray(contactIdentities.identity, list)).all().map((r) => r.contactId))]
    const keep = had[0] ?? newId()
    const kept = had[0] ? db.select().from(contacts).where(eq(contacts.id, keep)).get() : undefined
    const title = name?.trim() || kept?.name || list[0]
    if (kept) db.update(contacts).set({ name: title }).where(eq(contacts.id, keep)).run()
    else db.insert(contacts).values({ id: keep, name: title }).run()
    const others = had.slice(1)
    if (others.length) {
      db.update(contactIdentities).set({ contactId: keep }).where(inArray(contactIdentities.contactId, others)).run()
      db.delete(contacts).where(inArray(contacts.id, others)).run()
    }
    for (const identity of list) db.insert(contactIdentities).values({ identity, contactId: keep }).onConflictDoUpdate({ target: contactIdentities.identity, set: { contactId: keep } }).run()
    return one(keep)
  })
}

export function renameContact(id: string, name: string): ContactDTO {
  one(id)
  if (!name.trim()) bad('A name')
  db.update(contacts).set({ name: name.trim() }).where(eq(contacts.id, id)).run()
  return one(id)
}

/** One identity out of its contact (on its own again); a contact left with none goes. */
export function separateIdentity(id: string, identity: string): ContactDTO | null {
  const c = one(id)
  if (!c.identities.includes(identity)) notFound('identity')
  db.delete(contactIdentities).where(eq(contactIdentities.identity, identity)).run()
  if (c.identities.length > 1) return one(id)
  db.delete(contacts).where(eq(contacts.id, id)).run()
  return null
}

/** The contact goes; each of its identities is on its own again. */
export function deleteContact(id: string) {
  one(id)
  db.delete(contactIdentities).where(eq(contactIdentities.contactId, id)).run()
  db.delete(contacts).where(eq(contacts.id, id)).run()
}
