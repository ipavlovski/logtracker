import { createHash } from 'node:crypto'
import { and, asc, desc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm'
import { today } from '../../../shared/dates.ts'
import { newId } from '../../../shared/id.ts'
import type { AccountDTO, Budgets, Cadence, CsvMapping, CsvPreview, MonthSummary, ScheduledPaymentDTO, TransactionDTO } from '../../../shared/types.ts'
import { db } from '../../db/client.ts'
import { accounts, scheduledPayments, transactions } from '../../db/schema.ts'
import type { Tagged } from '../../../shared/taxonomy.ts'
import { applyRulesToNew, dropItems, retag, tagged, taggedOne, tagNew, untagged } from '../taxonomy.ts'
import { getSetting, setSetting } from '../settings.ts'
import { noUndo } from '../undo.ts'
import { notFound } from '../validate.ts'
import { readStatement, type StatementLine } from './csv.ts'

// Finance: accounts, transactions (logged by hand, imported from bank statements, or made by a scheduled payment
// being paid) and scheduled payments (rent, subscriptions…), with a month's totals by category.

type TxRow = typeof transactions.$inferSelect
const toTx = ({ importHash: _h, createdAt: _c, ...r }: TxRow & Tagged): TransactionDTO => r

type ScheduledRow = typeof scheduledPayments.$inferSelect
const toScheduled = ({ createdAt: _c, ...r }: ScheduledRow): ScheduledPaymentDTO => r

// ── accounts ───────────────────────────────────────────────────────────────

export const listAccounts = (): AccountDTO[] => db.select({ id: accounts.id, name: accounts.name, currency: accounts.currency }).from(accounts).orderBy(asc(accounts.name)).all()

export function createAccount(name: string, currency = 'CAD'): AccountDTO {
  const row = { id: newId(), name, currency, createdAt: Date.now() }
  db.insert(accounts).values(row).run()
  return { id: row.id, name, currency }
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
  const [cols, tags] = untagged(b)
  const row = { id: newId(), transfer: false, ...cols, source, importHash: null, createdAt: Date.now() }
  db.insert(transactions).values(row).run()
  tagNew('transaction', row.id, tags)
  return toTx(taggedOne('transaction', row))
}

const txRow = (id: string) => db.select().from(transactions).where(eq(transactions.id, id)).get() ?? notFound('transaction')

export function updateTransaction(id: string, b: Partial<TransactionBody>): TransactionDTO {
  txRow(id)
  const [cols, tags] = untagged(b)
  if (Object.keys(cols).length) db.update(transactions).set(cols).where(eq(transactions.id, id)).run()
  retag('transaction', id, tags)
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

/**
 * The category each payee had the last time one of its transactions was given one (by hand, or on a statement line
 * afterwards), so a statement mostly categorizes itself. The same text first; failing that, the same shop under
 * another branch or reference number.
 */
function categoryGuesser(): (payee: string) => string {
  const exact = new Map<string, string>()
  const loose = new Map<string, string>()
  const rows = db
    .select({ payee: transactions.payee, category: transactions.category })
    .from(transactions)
    .where(ne(transactions.category, ''))
    .orderBy(desc(transactions.date), desc(transactions.createdAt))
    .all()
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
  return { headers: r.headers, mapping: r.mapping, sample: r.sample, remembered: !!remembered, skipped: r.skipped, rows: r.lines.map((l, i) => ({ ...l, category: guess(l.payee), duplicate: have[i]! })) }
}

/** Imports a statement's new lines; lines imported before (an overlapping statement) are left out. */
export function importStatement(text: string, accountId: string | null, mapping?: CsvMapping): { added: number; duplicates: number; skipped: number } {
  const r = readStatement(text, mapping ?? rememberedMapping(text, accountId))
  const hashes = lineHashes(accountId, r.lines)
  const have = alreadyImported(accountId, r.lines)
  const guess = categoryGuesser()
  const now = Date.now()
  let added = 0
  db.transaction(() => {
    r.lines.forEach((l, i) => {
      if (have[i]) return
      db.insert(transactions)
        .values({ id: newId(), accountId, date: l.date, amount: l.amount, payee: l.payee, category: guess(l.payee), notes: '', transfer: false, source: 'csv', importHash: hashes[i]!, createdAt: now })
        .run()
      added++
    })
  })
  if (added) applyRulesToNew('transaction')
  // The next statement of this account is read the same way.
  if (r.lines.length) noUndo(() => setSetting(mappingKey(accountId), { headers: r.headers, mapping: r.mapping } satisfies SavedMapping))
  return { added, duplicates: r.lines.length - added, skipped: r.skipped }
}

export function monthSummary(month: string): MonthSummary {
  const rows = db
    .select({ amount: transactions.amount, category: transactions.category })
    .from(transactions)
    .where(and(gte(transactions.date, `${month}-01`), lte(transactions.date, `${month}-31`), eq(transactions.transfer, false)))
    .all()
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
  return { month, income, spent, byCategory: [...byCategory].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount) }
}

/** Money out and in for each of the `count` months up to `to` (YYYY-MM), oldest first; transfers left out. */
export function monthTotals(to: string, count = 12): { month: string; income: number; spent: number }[] {
  const [y, m] = to.split('-').map(Number) as [number, number]
  const months = Array.from({ length: count }, (_, i) => {
    const d = new Date(y, m - 1 - (count - 1 - i), 1)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  })
  const rows = db.all<{ month: string; income: number; spent: number }>(
    sql`SELECT substr(date, 1, 7) AS month, coalesce(sum(CASE WHEN amount > 0 THEN amount END), 0) AS income, coalesce(-sum(CASE WHEN amount < 0 THEN amount END), 0) AS spent
        FROM transactions WHERE date >= ${`${months[0]}-01`} AND date <= ${`${to}-31`} AND transfer = 0 GROUP BY 1`,
  )
  const by = new Map(rows.map((r) => [r.month, r]))
  return months.map((month) => by.get(month) ?? { month, income: 0, spent: 0 })
}

/** What each category may cost a month. */
export const getBudgets = (): Budgets => getSetting<Budgets>('finance.budgets', {})

export function setBudgets(b: Budgets): Budgets {
  const clean: Budgets = {}
  for (const [k, v] of Object.entries(b)) if (k.trim() && Number.isInteger(v) && v > 0) clean[k.trim()] = v
  setSetting('finance.budgets', clean)
  return clean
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
