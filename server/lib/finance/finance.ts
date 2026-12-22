import { createHash } from 'node:crypto'
import { and, asc, desc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm'
import { today } from '../../../shared/dates.ts'
import { newId } from '../../../shared/id.ts'
import type { AccountDTO, Budgets, Cadence, CsvMapping, CsvPreview, MonthSummary, ScheduledPaymentDTO, TransactionDTO } from '../../../shared/types.ts'
import { db } from '../../db/client.ts'
import { accounts, scheduledPayments, transactions } from '../../db/schema.ts'
import type { Tagged } from '../../../shared/taxonomy.ts'
import { normalizeTag } from '../../../shared/logs/tags.ts'
import { applyRulesToNew, changeItems, dropItems, retag, tagged, taggedOne, tagNew, tagsFor, untagged } from '../taxonomy.ts'
import { getSetting, setSetting } from '../settings.ts'
import { noUndo } from '../undo.ts'
import { newBatchId, recordBatch } from '../batches.ts'
import { bad, notFound } from '../validate.ts'
import { isOfx, readStatement, type StatementLine } from './csv.ts'

// Finance: accounts, transactions (logged by hand, imported from bank statements, or made by a scheduled payment
// being paid) and scheduled payments (rent, subscriptions…), with a month's totals by category.
//
// A transaction's category is a tag: `spend/groceries`, one at most. It is renamed, merged, coloured and looked up
// as any tag is, and what is spent on it shows under it in the Logs. The Finance tab shows and takes it without the
// prefix, apart from the other tags; the `category` column is from before, and stays empty.

const SPEND = 'spend/'
const isSpend = (tag: string) => tag.startsWith(SPEND)
/** A category as its tag: "Eating out" → spend/eating-out. Empty when there is nothing to name. */
const spendTag = (category: string) => (normalizeTag(category) ? `${SPEND}${normalizeTag(category)}` : '')
/** A category as it is stored and shown: the tag's path under spend/. */
export const normalizeCategory = (category: string) => normalizeTag(category)
const categoryOf = (tags: string[]) => tags.find(isSpend)?.slice(SPEND.length) ?? ''

type TxRow = typeof transactions.$inferSelect
const toTx = ({ importHash: _h, batchId: _b, createdAt: _c, ...r }: TxRow & Tagged): TransactionDTO => ({ ...r, category: categoryOf(r.tags), tags: r.tags.filter((t) => !isSpend(t)) })

/** The tags a transaction ends up with: the ones given (or the ones it has), and its category's. */
function tagsWith(id: string | null, tags: string[] | undefined, category: string | undefined): string[] | undefined {
  if (tags === undefined && category === undefined) return undefined
  const now = id && (tags === undefined || category === undefined) ? (tagsFor('transaction', [id]).get(id) ?? []) : []
  const plain = (tags ?? now).filter((t) => !isSpend(t))
  // A spend/… tag given among the tags is the category, unless one is given outright.
  const spend = category !== undefined ? spendTag(category) : ((tags ?? []).find(isSpend) ?? now.find(isSpend) ?? '')
  return spend ? [...plain, spend] : plain
}

type ScheduledRow = typeof scheduledPayments.$inferSelect
const toScheduled = ({ createdAt: _c, ...r }: ScheduledRow): ScheduledPaymentDTO => r

// ── accounts ───────────────────────────────────────────────────────────────

export const listAccounts = (): AccountDTO[] => db.select({ id: accounts.id, name: accounts.name, currency: accounts.currency }).from(accounts).orderBy(asc(accounts.name)).all()

/** An ISO 4217 code as stored: three capitals. */
export const currencyCode = (code: string) => (/^[A-Za-z]{3}$/.test(code.trim()) ? code.trim().toUpperCase() : bad(`${code || 'That'} is not a currency code`))

export function createAccount(name: string, currency = 'CAD'): AccountDTO {
  currency = currencyCode(currency)
  const row = { id: newId(), name, currency, createdAt: Date.now() }
  db.insert(accounts).values(row).run()
  return { id: row.id, name, currency }
}

export function updateAccount(id: string, b: { name?: string; currency?: string }): AccountDTO {
  db.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, id)).get() ?? notFound('account')
  const cols = { ...(b.name !== undefined && { name: b.name }), ...(b.currency !== undefined && { currency: currencyCode(b.currency) }) }
  if (Object.keys(cols).length) db.update(accounts).set(cols).where(eq(accounts.id, id)).run()
  return listAccounts().find((a) => a.id === id)!
}

export function deleteAccount(id: string) {
  db.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, id)).get() ?? notFound('account')
  db.delete(accounts).where(eq(accounts.id, id)).run()
}

// ── transactions ───────────────────────────────────────────────────────────

export function listTransactions(from: string, to: string): TransactionDTO[] {
  return tagged(
    'transaction',
    db
      .select()
      .from(transactions)
      .where(and(gte(transactions.date, from), lte(transactions.date, to)))
      .orderBy(desc(transactions.date), desc(transactions.createdAt))
      .all(),
  ).map(toTx)
}

export type TransactionBody = Omit<TransactionDTO, 'id' | 'source' | 'tags' | 'area' | 'transfer'> & Partial<Tagged> & { transfer?: boolean }

export function createTransaction(b: TransactionBody, source: TransactionDTO['source'] = 'manual'): TransactionDTO {
  const [{ category, ...cols }, tags] = untagged(b)
  const row = { id: newId(), transfer: false, ...cols, category: '', source, importHash: null, batchId: null, createdAt: Date.now() }
  db.insert(transactions).values(row).run()
  tagNew('transaction', row.id, { ...tags, tags: tagsWith(null, tags.tags ?? [], category) })
  return toTx(taggedOne('transaction', row))
}

const txRow = (id: string) => db.select().from(transactions).where(eq(transactions.id, id)).get() ?? notFound('transaction')

export function updateTransaction(id: string, b: Partial<TransactionBody>): TransactionDTO {
  txRow(id)
  const [{ category, ...cols }, tags] = untagged(b)
  if (Object.keys(cols).length) db.update(transactions).set(cols).where(eq(transactions.id, id)).run()
  retag('transaction', id, { ...tags, tags: tagsWith(id, tags.tags, category) })
  return toTx(taggedOne('transaction', txRow(id)))
}

export function deleteTransaction(id: string) {
  txRow(id)
  db.delete(transactions).where(eq(transactions.id, id)).run()
  dropItems('transaction', [id])
}

/** A statement line's hash: day, amount and description (the nth such line, for genuine repeats), per account. */
function lineHashes(accountId: string | null, lines: StatementLine[]): string[] {
  const seen = new Map<string, number>()
  return lines.map((l) => {
    const key = `${accountId ?? ''}|${l.date}|${l.amount}|${l.payee.toLowerCase()}`
    const n = (seen.get(key) ?? 0) + 1
    seen.set(key, n)
    return createHash('sha256').update(`${key}|${n}`).digest('hex').slice(0, 32)
  })
}

/**
 * Which of the lines are imported already. A line counts whichever account it was imported under (or none): the same
 * file read once without an account and once with one is still the same statement.
 */
function alreadyImported(accountId: string | null, lines: StatementLine[]): boolean[] {
  const have = new Array<boolean>(lines.length).fill(false)
  if (!lines.length) return have
  const others = [null, ...listAccounts().map((a) => a.id)].filter((id) => id !== accountId)
  for (const id of [accountId, ...others]) {
    const hashes = lineHashes(id, lines)
    const found = new Set<string>()
    for (let i = 0; i < hashes.length; i += 500)
      for (const r of db
        .select({ h: transactions.importHash })
        .from(transactions)
        .where(inArray(transactions.importHash, hashes.slice(i, i + 500)))
        .all())
        found.add(r.h!)
    hashes.forEach((h, i) => found.has(h) && (have[i] = true))
  }
  return have
}

/** A payee's words without store numbers, dates and punctuation: "GROCER #1234 TORONTO ON" → grocer, toronto, on. */
export function payeeWords(payee: string): string[] {
  return payee
    .toLowerCase()
    .replace(/[#*]?\d[\d\-/.:]*/g, ' ')
    .replace(/[^\p{L}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .slice(0, 3)
}

// Words banks put in front of the payee: on their own they say nothing about where the money went.
const BANK_WORDS = new Set(['payment', 'purchase', 'transfer', 'interac', 'debit', 'credit', 'withdrawal', 'deposit', 'preauthorized', 'point', 'online', 'visa', 'mastercard', 'the'])

/** The keys a payee is looked up by, most telling first: its first three words, two, then one. */
function payeeKeys(payee: string): string[] {
  const w = payeeWords(payee)
  const keys: string[] = []
  for (let n = w.length; n >= 1; n--) {
    if (n === 1 && (w[0]!.length < 4 || BANK_WORDS.has(w[0]!))) break
    keys.push(w.slice(0, n).join(' '))
  }
  return keys
}

/** The category of every transaction that has one, by transaction id. */
function allCategories(): Map<string, string> {
  const out = new Map<string, string>()
  for (const [id, tags] of tagsFor('transaction')) {
    const c = categoryOf(tags)
    if (c) out.set(id, c)
  }
  return out
}

/**
 * The category each payee had the last time one of its transactions was given one (by hand, or on a statement line
 * afterwards), so a statement mostly categorizes itself. The same text first; failing that, the same shop under
 * another branch or reference number.
 */
function categoryGuesser(): (payee: string) => string {
  const exact = new Map<string, string>()
  const loose = new Map<string, string>()
  const categories = allCategories()
  const rows = db
    .select({ id: transactions.id, payee: transactions.payee })
    .from(transactions)
    .orderBy(desc(transactions.date), desc(transactions.createdAt))
    .all()
    .flatMap((r) => (categories.has(r.id) ? [{ payee: r.payee, category: categories.get(r.id)! }] : []))
  for (const r of rows) {
    if (!exact.has(r.payee)) exact.set(r.payee, r.category)
    for (const k of payeeKeys(r.payee)) if (!loose.has(k)) loose.set(k, r.category)
  }
  return (payee) => {
    const known = exact.get(payee)
    if (known !== undefined) return known
    for (const k of payeeKeys(payee)) if (loose.has(k)) return loose.get(k)!
    return ''
  }
}

interface SavedMapping {
  headers: string[]
  mapping: CsvMapping
}
const mappingKey = (accountId: string | null) => `finance.mapping.${accountId ?? 'none'}`

/** The way this account's last statement was read, when this file has the same columns. */
function rememberedMapping(text: string, accountId: string | null): CsvMapping | undefined {
  if (isOfx(text)) return undefined
  const saved = getSetting<SavedMapping | null>(mappingKey(accountId), null)
  if (!saved) return undefined
  const { headers } = readStatement(text.slice(0, 20_000), saved.mapping)
  return headers.length === saved.headers.length && headers.every((h, i) => h === saved.headers[i]) ? saved.mapping : undefined
}

/** What importing a statement would add: its lines as read, the ones already imported marked. */
export function previewStatement(text: string, accountId: string | null, mapping?: CsvMapping): CsvPreview {
  const remembered = mapping ? undefined : rememberedMapping(text, accountId)
  const r = readStatement(text, mapping ?? remembered)
  const have = alreadyImported(accountId, r.lines)
  const guess = categoryGuesser()
  return { headers: r.headers, mapping: r.mapping, sample: r.sample, remembered: !!remembered && !r.ofx, ...(r.ofx && { ofx: true }), skipped: r.skipped, rows: r.lines.map((l, i) => ({ ...l, category: guess(l.payee), duplicate: have[i]! })) }
}

/** Imports a statement's new lines; lines imported before (an overlapping statement) are left out. */
export function importStatement(text: string, accountId: string | null, mapping?: CsvMapping, name = 'statement'): { added: number; duplicates: number; skipped: number } {
  const r = readStatement(text, mapping ?? rememberedMapping(text, accountId))
  const hashes = lineHashes(accountId, r.lines)
  const have = alreadyImported(accountId, r.lines)
  const guess = categoryGuesser()
  const now = Date.now()
  const batchId = newBatchId()
  let added = 0
  const guessed = new Map<string, string[]>()
  db.transaction(() => {
    r.lines.forEach((l, i) => {
      if (have[i]) return
      const id = newId()
      db.insert(transactions).values({ id, accountId, date: l.date, amount: l.amount, payee: l.payee, category: '', notes: '', transfer: false, source: 'csv', importHash: hashes[i]!, batchId, createdAt: now }).run()
      const category = guess(l.payee)
      if (category) guessed.set(category, [...(guessed.get(category) ?? []), id])
      added++
    })
  })
  for (const [category, ids] of guessed) changeItems({ kind: 'transaction', ids, add: [spendTag(category)] })
  recordBatch(batchId, 'finance', name, added)
  if (added) applyRulesToNew('transaction')
  // The next statement of this account is read the same way.
  if (r.lines.length && !r.ofx) noUndo(() => setSetting(mappingKey(accountId), { headers: r.headers, mapping: r.mapping } satisfies SavedMapping))
  return { added, duplicates: r.lines.length - added, skipped: r.skipped }
}

/**
 * A month's money out and in, and the money out per category. With `currency`, of the accounts kept in it (and of
 * what has no account); what the other accounts saw is totalled apart, per currency: amounts in two currencies do
 * not add up.
 */
export function monthSummary(month: string, currency?: string): MonthSummary {
  const kept = new Map(listAccounts().map((a) => [a.id, a.currency]))
  const others = new Map<string, { currency: string; income: number; spent: number }>()
  const rows = tagged(
    'transaction',
    db
      .select({ id: transactions.id, amount: transactions.amount, accountId: transactions.accountId })
      .from(transactions)
      .where(and(gte(transactions.date, `${month}-01`), lte(transactions.date, `${month}-31`), eq(transactions.transfer, false)))
      .all(),
  ).flatMap((r) => {
    const cur = (r.accountId && kept.get(r.accountId)) || currency
    if (!currency || cur === currency) return [{ amount: r.amount, category: categoryOf(r.tags) }]
    const o = others.get(cur!) ?? others.set(cur!, { currency: cur!, income: 0, spent: 0 }).get(cur!)!
    if (r.amount >= 0) o.income += r.amount
    else o.spent -= r.amount
    return []
  })
  const byCategory = new Map<string, number>()
  let income = 0
  let spent = 0
  for (const r of rows) {
    if (r.amount >= 0) income += r.amount
    else {
      spent -= r.amount
      byCategory.set(r.category || 'uncategorized', (byCategory.get(r.category || 'uncategorized') ?? 0) - r.amount)
    }
  }
  return { month, income, spent, byCategory: [...byCategory].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount), others: [...others.values()] }
}

/**
 * Money out and in for each of the `count` months up to `to` (YYYY-MM), oldest first; transfers left out. With
 * `currency`, of the accounts kept in it and of what has no account.
 */
export function monthTotals(to: string, count = 12, currency?: string): { month: string; income: number; spent: number }[] {
  const [y, m] = to.split('-').map(Number) as [number, number]
  const months = Array.from({ length: count }, (_, i) => {
    const d = new Date(y, m - 1 - (count - 1 - i), 1)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  })
  const rows = db.all<{ month: string; income: number; spent: number }>(
    sql`SELECT substr(date, 1, 7) AS month, coalesce(sum(CASE WHEN amount > 0 THEN amount END), 0) AS income, coalesce(-sum(CASE WHEN amount < 0 THEN amount END), 0) AS spent
        FROM transactions t WHERE date >= ${`${months[0]}-01`} AND date <= ${`${to}-31`} AND transfer = 0
          AND (${currency ?? null} IS NULL OR coalesce((SELECT a.currency FROM accounts a WHERE a.id = t.account_id), ${currency ?? null}) = ${currency ?? null}) GROUP BY 1`,
  )
  const by = new Map(rows.map((r) => [r.month, r]))
  return months.map((month) => by.get(month) ?? { month, income: 0, spent: 0 })
}

/** What each category may cost a month. */
export const getBudgets = (): Budgets => getSetting<Budgets>('finance.budgets', {})

export function setBudgets(b: Budgets): Budgets {
  const clean: Budgets = {}
  for (const [k, v] of Object.entries(b)) if (normalizeCategory(k) && Number.isInteger(v) && v > 0) clean[normalizeCategory(k)] = v
  setSetting('finance.budgets', clean)
  return clean
}

/**
 * Categories written as text on transactions (before 0.5) become their `spend/…` tags, and budgets go by the same
 * names. Runs at start; once there is nothing left to move it does nothing.
 */
export function moveCategoriesToTags(): number {
  const rows = db.select({ id: transactions.id, category: transactions.category }).from(transactions).where(ne(transactions.category, '')).all()
  if (!rows.length) return 0
  const byTag = new Map<string, string[]>()
  for (const r of rows) {
    const tag = spendTag(r.category)
    if (tag) byTag.set(tag, [...(byTag.get(tag) ?? []), r.id])
  }
  const have = allCategories()
  for (const [tag, ids] of byTag) {
    // One it was given as a tag meanwhile stays.
    const todo = ids.filter((id) => !have.has(id))
    if (todo.length) changeItems({ kind: 'transaction', ids: todo, add: [tag] })
  }
  db.update(transactions).set({ category: '' }).where(ne(transactions.category, '')).run()
  setBudgets(getBudgets())
  return rows.length
}

// ── scheduled payments ─────────────────────────────────────────────────────

export const listScheduled = (): ScheduledPaymentDTO[] => db.select().from(scheduledPayments).orderBy(asc(scheduledPayments.nextDue)).all().map(toScheduled)

export type ScheduledBody = Omit<ScheduledPaymentDTO, 'id' | 'archived' | 'anchorDay'>

const dayOfMonth = (date: string) => Number(date.slice(8, 10))

export function createScheduled(b: ScheduledBody): ScheduledPaymentDTO {
  const row = { id: newId(), ...b, anchorDay: dayOfMonth(b.nextDue), archived: false, createdAt: Date.now() }
  db.insert(scheduledPayments).values(row).run()
  return toScheduled(row)
}

const scheduledRow = (id: string) => db.select().from(scheduledPayments).where(eq(scheduledPayments.id, id)).get() ?? notFound('scheduled payment')

export function updateScheduled(id: string, b: Partial<ScheduledBody & { archived: boolean }>): ScheduledPaymentDTO {
  scheduledRow(id)
  // A due date set by hand is the day it falls on from now on.
  const set = b.nextDue ? { ...b, anchorDay: dayOfMonth(b.nextDue) } : b
  if (Object.keys(set).length) db.update(scheduledPayments).set(set).where(eq(scheduledPayments.id, id)).run()
  return toScheduled(scheduledRow(id))
}

export function deleteScheduled(id: string) {
  scheduledRow(id)
  db.delete(scheduledPayments).where(eq(scheduledPayments.id, id)).run()
}

/**
 * The due date after `date` for a cadence. Monthly and longer ones fall on `anchorDay` (the day of `date` when not
 * given), or on the month's last day when it is shorter: due on the 31st, then Feb 28th, then March 31st again.
 */
export function nextDueAfter(date: string, cadence: Cadence, anchorDay?: number | null): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  if (cadence === 'weekly') {
    const t = new Date(y, m - 1, d + 7)
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`
  }
  const months = cadence === 'monthly' ? 1 : cadence === 'quarterly' ? 3 : 12
  const target = new Date(y, m - 1 + months, 1)
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()
  return `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(Math.min(anchorDay ?? d, last)).padStart(2, '0')}`
}

/** Logs a scheduled payment as paid (a transaction on `date`, today by default) and moves it to its next due date. */
export function markPaid(id: string, date = today()): { transaction: TransactionDTO; scheduled: ScheduledPaymentDTO } {
  const s = scheduledRow(id)
  const transaction = db.transaction(() => {
    const tx = createTransaction({ accountId: s.accountId, date, amount: s.amount, payee: s.payee, category: s.category, notes: '' }, 'scheduled')
    db.update(scheduledPayments).set({ nextDue: nextDueAfter(s.nextDue, s.cadence, s.anchorDay) }).where(eq(scheduledPayments.id, id)).run()
    return tx
  })
  return { transaction, scheduled: toScheduled(scheduledRow(id)) }
}
