import { useMemo, useState, type ReactNode } from 'react'
import { formatJournalDate, today } from '../../../shared/dates.ts'
import type { AccountDTO, Cadence, CsvMapping, CsvPreview, ScheduledPaymentDTO, TransactionDTO, Budgets } from '../../../shared/types.ts'
import { api, unwrap } from '../../api.ts'
import { useFetch } from '../../hooks/useFetch.ts'
import { inform, notify, validCurrency } from '../../state/ui.ts'
import { BulkTags, SelectAll, SelectCell, useSelection } from '../Taxonomy/Selection.tsx'
import { DateInput } from '../DatePicker/DateInput.tsx'
import { TagCell, TagLabel, TagsField } from '../Taxonomy/Taxonomy.tsx'
import { Modal, ModalActions } from '../Modal/Modal.tsx'
import tab from '../Tab/Tab.module.css'
import { money, useCurrency } from '../../state/locale.ts'
import styles from './Finance.module.css'

// A category is a tag under spend/ (spend/groceries), shown here without the prefix and apart from the other tags.
// The Finance tab: a month of transactions with its totals by category, expenses logged by hand, bank statements
// imported from CSV (with a preview, and lines imported before left out), and scheduled payments, which log a
// transaction and move to their next due date when marked paid. Amounts are cents; negative is money out. Transactions
// can be tagged; the month's spending is also totalled per tag. The month can be narrowed to one account or to what
// matches a search, and the totals follow. A click on a payee edits the transaction, or the scheduled payment.

const CADENCES: Cadence[] = ['weekly', 'monthly', 'quarterly', 'yearly']


/** "12.50" → 1250 cents; null when it isn't an amount. */
const toCents = (s: string): number | null => {
  const n = Number(s.replace(/[,$\s]/g, ''))
  return s.trim() && Number.isFinite(n) ? Math.round(n * 100) : null
}

const shiftMonth = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number) as [number, number]
  const d = new Date(y, m - 1 + n, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** "2026-11" → "2026-11-30". */
const lastDay = (month: string) => `${month}-${String(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()).padStart(2, '0')}`

const fail = (err: Error) => notify(err.message)

export function Finance() {
  const cur = useCurrency() // amounts redraw when the currency changes
  const [month, setMonth] = useState(today().slice(0, 7))
  const [bump, setBump] = useState(0)
  const [importing, setImporting] = useState(false)
  const [account, setAccount] = useState('')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<TransactionDTO | null>(null)
  const reload = () => setBump((n) => n + 1)
  const key = `${month}|${bump}`
  const txs = useFetch(`fin-tx|${key}`, (signal) => unwrap(api.finance.transactions.$get({ query: { from: `${month}-01`, to: lastDay(month) } }, { init: { signal } })))
  const scheduled = useFetch(`fin-sched|${bump}`, (signal) => unwrap(api.finance.scheduled.$get({}, { init: { signal } })))
  const accounts = useFetch(`fin-acc|${bump}`, (signal) => unwrap(api.finance.accounts.$get({}, { init: { signal } })))
  const accountList = accounts.data?.accounts ?? []
  const year = useFetch(`fin-months|${key}|${cur}`, (signal) => unwrap(api.finance.months.$get({ query: { to: month, currency: cur } }, { init: { signal } })))
  const budgetsData = useFetch(`fin-budgets|${bump}`, (signal) => unwrap(api.finance.budgets.$get({}, { init: { signal } })))
  const budgets = budgetsData.data?.budgets ?? {}
  const [budgeting, setBudgeting] = useState(false)
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (txs.data?.transactions ?? []).filter(
      (t) => (!account || (account === 'none' ? !t.accountId : t.accountId === account)) && (!q || [t.payee, t.category, t.notes, ...t.tags].some((v) => v.toLowerCase().includes(q))),
    )
  }, [txs.data, account, query])
  // Rows can be picked, to tag several at once.
  const shownIds = useMemo(() => shown.map((t) => t.id), [shown])
  const sel = useSelection(shownIds)
  // An account's amounts are in its currency; what has no account is in the app's. Amounts in two currencies do
  // not add up: the totals are of the app's currency, the others' beside them.
  const currencyOf = useMemo(() => {
    const kept = new Map(accountList.map((a) => [a.id, a.currency]))
    return (t: TransactionDTO) => (t.accountId && kept.get(t.accountId)) || cur
  }, [accounts.data, cur]) // eslint-disable-line react-hooks/exhaustive-deps
  const summary = useMemo(() => summarize(shown.filter((t) => currencyOf(t) === cur)), [shown, currencyOf, cur])
  const others = useMemo(
    () => [...new Set(shown.map(currencyOf))].filter((c) => c !== cur).sort().map((c) => ({ currency: c, ...summarize(shown.filter((t) => currencyOf(t) === c)) })),
    [shown, currencyOf, cur],
  )
  const categories = useMemo(() => [...new Set((txs.data?.transactions ?? []).map((t) => t.category).filter(Boolean))].sort(), [txs.data])
  const narrowed = !!account || !!query.trim()

  return (
    <div className={tab.frame}>
      <header className={tab.header}>
        <h2>Finance</h2>
        <div className={tab.row}>
          <button onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">
            ‹
          </button>
          <b className={styles.month}>{new Date(month + '-01T12:00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</b>
          <button onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month">
            ›
          </button>
        </div>
        <span className={tab.spacer} />
        <input className={styles.search} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search the month" aria-label="Search the month's transactions" />
        {accountList.length > 0 && (
          <select value={account} onChange={(e) => setAccount(e.target.value)} aria-label="Show one account">
            <option value="">All accounts</option>
            {accountList.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
            <option value="none">No account</option>
          </select>
        )}
        <button onClick={() => setImporting(true)}>Import statement…</button>
      </header>
      <div className={`${tab.body} ${tab.columns}`}>
        <div className={tab.section}>
          <ExpenseForm accounts={accountList} onAdded={reload} />
          {txs.error && <p className={tab.error}>{txs.error.message}</p>}
          <BulkTags kind="transaction" sel={sel} onChanged={reload} />
          {!txs.data && !txs.error ? (
            <p className={tab.empty}>Loading…</p>
          ) : txs.data && !txs.data.transactions.length ? (
            <p className={tab.empty}>Nothing this month. Log an expense above, import a bank statement (CSV), or mark a scheduled payment paid.</p>
          ) : txs.data && !shown.length ? (
            <p className={tab.empty}>Nothing this month matches.</p>
          ) : (
            <table className={tab.table}>
              <thead>
                <tr>
                  <SelectAll sel={sel} />
                  <th>Date</th>
                  <th>Payee</th>
                  <th>Category</th>
                  <th>Tags</th>
                  <th className={tab.num}>Amount</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((t) => (
                  <TxRow key={t.id} tx={t} currency={currencyOf(t)} onChanged={reload} onEdit={() => setEditing(t)} pick={<SelectCell sel={sel} id={t.id} />} />
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className={tab.section}>
          <section className={tab.card}>
            <h3>{narrowed ? 'What is shown' : 'This month'}</h3>
            <div className={styles.totals}>
              <span>
                Out <b className={tab.neg}>{money(summary.spent)}</b>
              </span>
              <span>
                In <b className={tab.pos}>{money(summary.income)}</b>
              </span>
            </div>
            {others.map((o) => (
              <div key={o.currency} className={`${styles.totals} ${styles.other}`} title={`On accounts kept in ${o.currency}: not part of the figures above`}>
                <span>
                  Out <b className={tab.neg}>{money(o.spent, o.currency)}</b>
                </span>
                <span>
                  In <b className={tab.pos}>{money(o.income, o.currency)}</b>
                </span>
              </div>
            ))}
            {summary.moved > 0 && <p className={styles.moved}>{money(summary.moved)} moved between your accounts is not counted.</p>}
            <ul className={styles.cats}>
              {withBudgets(summary.byCategory, narrowed ? {} : budgets).map((c) => (
                <li key={c.category} title={c.budget ? `${money(c.amount)} of ${money(c.budget)} a month` : undefined}>
                  <span>{c.category}</span>
                  {c.budget ? (
                    <span className={styles.track}>
                      <span className={`${styles.bar} ${c.amount > c.budget ? styles.over : styles.within}`} style={{ width: `${Math.min(1, c.amount / c.budget) * 100}%` }} />
                    </span>
                  ) : (
                    <span className={styles.bar} style={{ width: `${(c.amount / Math.max(1, summary.spent)) * 100}%` }} />
                  )}
                  <b>
                    {money(c.amount)}
                    {c.budget ? <span className={tab.muted}> / {money(c.budget)}</span> : null}
                  </b>
                </li>
              ))}
            </ul>
            <button className={styles.budgets} onClick={() => setBudgeting(true)}>
              Budgets…
            </button>
          </section>
          {year.data && year.data.months.some((m) => m.spent || m.income) && <YearStrip months={year.data.months} current={month} onPick={setMonth} />}
          <ByTag transactions={shown} />
          <Scheduled list={scheduled.data?.scheduled ?? []} accounts={accountList} onChanged={reload} />
          <Accounts list={accountList} onChanged={reload} />
        </div>
      </div>
      {budgeting && <BudgetsDialog budgets={budgets} categories={categories} onClose={() => setBudgeting(false)} onSaved={reload} />}
      {editing && <TxEditor tx={editing} accounts={accountList} onClose={() => setEditing(null)} onSaved={reload} />}
      <datalist id="finance-categories">
        {categories.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      {importing && <ImportDialog accounts={accountList} onClose={() => setImporting(false)} onImported={reload} />}
    </div>
  )
}

/** Money out and in, and the money out per category, largest first. Money moved between one's own accounts is neither. */
function summarize(transactions: TransactionDTO[]) {
  const byCategory = new Map<string, number>()
  let income = 0
  let spent = 0
  // A transfer shows as two rows when both accounts are imported (out of one, into the other), as one otherwise.
  let movedOut = 0
  let movedIn = 0
  for (const t of transactions) {
    if (t.transfer) t.amount < 0 ? (movedOut -= t.amount) : (movedIn += t.amount)
    else if (t.amount >= 0) income += t.amount
    else {
      spent -= t.amount
      byCategory.set(t.category || 'uncategorized', (byCategory.get(t.category || 'uncategorized') ?? 0) - t.amount)
    }
  }
  return { income, spent, moved: Math.max(movedOut, movedIn), byCategory: [...byCategory].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount) }
}

/** The categories with what each may cost a month; a budgeted one nothing was spent on is listed too. */
function withBudgets(byCategory: { category: string; amount: number }[], budgets: Budgets): { category: string; amount: number; budget?: number }[] {
  const seen = new Set(byCategory.map((c) => c.category))
  return [...byCategory.map((c) => ({ ...c, budget: budgets[c.category] })), ...Object.keys(budgets).filter((c) => !seen.has(c)).sort().map((category) => ({ category, amount: 0, budget: budgets[category] }))]
}

/** Twelve months of money out (and in, as a tick): click one to open it. */
function YearStrip({ months, current, onPick }: { months: { month: string; income: number; spent: number }[]; current: string; onPick: (month: string) => void }) {
  const top = Math.max(1, ...months.map((m) => Math.max(m.spent, m.income)))
  const spent = months.reduce((n, m) => n + m.spent, 0)
  const income = months.reduce((n, m) => n + m.income, 0)
  return (
    <section className={tab.card}>
      <h3>Twelve months</h3>
      <div className={styles.totals}>
        <span>
          Out <b className={tab.neg}>{money(spent)}</b>
        </span>
        <span>
          In <b className={tab.pos}>{money(income)}</b>
        </span>
        <span className={tab.muted}>{money(Math.round(spent / months.length))} a month</span>
      </div>
      <div className={styles.year}>
        {months.map((m) => (
          <button
            key={m.month}
            className={m.month === current ? styles.on : undefined}
            onClick={() => onPick(m.month)}
            title={`${new Date(m.month + '-01T12:00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}: out ${money(m.spent)}, in ${money(m.income)}`}
          >
            <span className={styles.cols}>
              <span className={styles.out} style={{ height: `${(m.spent / top) * 100}%` }} />
              <span className={styles.in} style={{ height: `${(m.income / top) * 100}%` }} />
            </span>
            <span>{new Date(m.month + '-01T12:00:00').toLocaleDateString(undefined, { month: 'narrow' })}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

/** What each category may cost a month. An empty amount is no budget. */
function BudgetsDialog({ budgets, categories, onClose, onSaved }: { budgets: Budgets; categories: string[]; onClose: () => void; onSaved: () => void }) {
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(budgets).map(([k, v]) => [k, typed(v)])))
  const [extra, setExtra] = useState('')
  const names = [...new Set([...Object.keys(draft), ...categories])].sort()
  const save = () => {
    const out: Budgets = {}
    for (const [k, v] of Object.entries(draft)) {
      if (!v.trim()) continue
      const cents = toCents(v)
      if (cents == null) return notify(`${k}: the amount isn’t a number`)
      if (cents > 0) out[k] = Math.abs(cents)
    }
    unwrap(api.finance.budgets.$put({ json: { budgets: out } })).then(() => {
      onSaved()
      onClose()
    }, fail)
  }
  const add = () => {
    const name = extra.trim()
    if (name && !(name in draft)) setDraft({ ...draft, [name]: '' })
    setExtra('')
  }
  return (
    <Modal title="Budgets, a month" onClose={onClose}>
      <div className={styles.budgetList}>
        {names.map((c) => (
          <label key={c}>
            <span>{c}</span>
            <input value={draft[c] ?? ''} onChange={(e) => setDraft({ ...draft, [c]: e.target.value })} size={9} inputMode="decimal" placeholder="none" />
          </label>
        ))}
        <label>
          <input value={extra} onChange={(e) => setExtra(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} placeholder="Another category" list="finance-categories" />
          <button onClick={add} disabled={!extra.trim()}>
            Add
          </button>
        </label>
      </div>
      <ModalActions>
        <button onClick={onClose}>Cancel</button>
        <button data-primary onClick={save}>
          Save
        </button>
      </ModalActions>
    </Modal>
  )
}

function AccountSelect({ accounts, value, onChange }: { accounts: AccountDTO[]; value: string; onChange: (id: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">—</option>
      {accounts.map((a) => (
        <option key={a.id} value={a.id}>
          {a.name}
        </option>
      ))}
    </select>
  )
}

/** Cents as typed: "12.50". */
const typed = (cents: number) => (Math.abs(cents) / 100).toFixed(2)

function TxEditor({ tx, accounts, onClose, onSaved }: { tx: TransactionDTO; accounts: AccountDTO[]; onClose: () => void; onSaved: () => void }) {
  const [date, setDate] = useState(tx.date)
  const [payee, setPayee] = useState(tx.payee)
  const [category, setCategory] = useState(tx.category)
  const [amount, setAmount] = useState(typed(tx.amount))
  const [income, setIncome] = useState(tx.amount > 0)
  const [accountId, setAccountId] = useState(tx.accountId ?? '')
  const [notes, setNotes] = useState(tx.notes)
  const [tags, setTags] = useState(tx.tags)
  const [area, setArea] = useState(tx.area)
  const [transfer, setTransfer] = useState(tx.transfer)
  const save = () => {
    const cents = toCents(amount)
    if (cents == null) return notify('The amount isn’t a number')
    unwrap(api.finance.transactions[':id'].$patch({ param: { id: tx.id }, json: { date, payee, category, notes, amount: income ? Math.abs(cents) : -Math.abs(cents), accountId: accountId || null, transfer, tags, area } })).then(() => {
      onSaved()
      onClose()
    }, fail)
  }
  return (
    <Modal title="Edit transaction" onClose={onClose}>
      <div className={`${tab.form} ${styles.editor}`} onKeyDown={(e) => e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement) && save()}>
        <label className={tab.wide}>
          Payee
          <input autoFocus value={payee} onChange={(e) => setPayee(e.target.value)} />
        </label>
        <label>
          Date
          <DateInput value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label>
          Amount
          <input value={amount} onChange={(e) => setAmount(e.target.value)} size={9} inputMode="decimal" />
        </label>
        <label>
          <span>
            <input type="checkbox" checked={income} onChange={(e) => setIncome(e.target.checked)} /> money in
          </span>
        </label>
        <label title="Money moved between your own accounts (paying off the card, moving to savings): not counted as spent or earned">
          <span>
            <input type="checkbox" checked={transfer} onChange={(e) => setTransfer(e.target.checked)} /> a transfer between my accounts
          </span>
        </label>
        <label>
          Category
          <input value={category} onChange={(e) => setCategory(e.target.value)} list="finance-categories" size={14} />
        </label>
        {accounts.length > 0 && (
          <label>
            Account
            <AccountSelect accounts={accounts} value={accountId} onChange={setAccountId} />
          </label>
        )}
        <label className={tab.wide}>
          Tags
          <TagsField tags={tags} onTags={setTags} area={area} onArea={setArea} />
        </label>
        <label className={styles.notes}>
          Notes
          <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
      </div>
      <ModalActions>
        <button onClick={onClose}>Cancel</button>
        <button data-primary onClick={save}>
          Save
        </button>
      </ModalActions>
    </Modal>
  )
}

function ExpenseForm({ accounts, onAdded }: { accounts: AccountDTO[]; onAdded: () => void }) {
  const [date, setDate] = useState(today())
  const [payee, setPayee] = useState('')
  const [category, setCategory] = useState('')
  const [amount, setAmount] = useState('')
  const [income, setIncome] = useState(false)
  const [accountId, setAccountId] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const add = () => {
    const cents = toCents(amount)
    if (cents == null) return notify('The amount isn’t a number')
    unwrap(api.finance.transactions.$post({ json: { date, payee, category, amount: income ? Math.abs(cents) : -Math.abs(cents), accountId: accountId || null, tags } })).then(() => {
      setPayee('')
      setAmount('')
      onAdded()
    }, fail)
  }
  return (
    <div className={tab.form} onKeyDown={(e) => e.key === 'Enter' && add()}>
      <label>
        Date
        <DateInput value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <label className={tab.wide}>
        Payee
        <input value={payee} onChange={(e) => setPayee(e.target.value)} placeholder="Where it went" />
      </label>
      <label>
        Category
        <input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="groceries" size={12} list="finance-categories" />
      </label>
      <label>
        Amount
        <input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" size={8} inputMode="decimal" />
      </label>
      {accounts.length > 0 && (
        <label>
          Account
          <AccountSelect accounts={accounts} value={accountId} onChange={setAccountId} />
        </label>
      )}
      <label>
        Tags
        <TagsField tags={tags} onTags={setTags} />
      </label>
      <button className={income ? tab.on : ''} onClick={() => setIncome((v) => !v)} title="Money in rather than out">
        income
      </button>
      <button className={tab.primary} onClick={add} disabled={!amount}>
        Log
      </button>
    </div>
  )
}

function TxRow({ tx, currency, onChanged, onEdit, pick }: { tx: TransactionDTO; currency: string; onChanged: () => void; onEdit: () => void; pick: ReactNode }) {
  const [category, setCategory] = useState(tx.category)
  // The category as saved elsewhere (the editor, an undo) wins over what this row last showed.
  const [seen, setSeen] = useState(tx.category)
  if (seen !== tx.category) {
    setSeen(tx.category)
    setCategory(tx.category)
  }
  const save = () => category !== tx.category && unwrap(api.finance.transactions[':id'].$patch({ param: { id: tx.id }, json: { category } })).then(onChanged, fail)
  return (
    <tr>
      {pick}
      <td className={tab.time}>{tx.date.slice(5)}</td>
      <td className={tab.clip} title={tx.notes ? `${tx.payee}\n${tx.notes}` : tx.payee}>
        <button className={styles.open} onClick={onEdit} title="Edit">
          {tx.payee || <span className={tab.muted}>—</span>}
        </button>
        {tx.source !== 'manual' && <span className={tab.muted}> · {tx.source}</span>}
        {tx.transfer && (
          <span className={tab.muted} title="A transfer between your accounts: not counted as spent or earned">
            {' '}
            · ⇄ transfer
          </span>
        )}
      </td>
      <td>
        <input className={styles.cat} value={category} onChange={(e) => setCategory(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} placeholder="—" list="finance-categories" />
      </td>
      <td>
        <TagCell kind="transaction" id={tx.id} tags={tx.tags} area={tx.area} onChanged={onChanged} keep={tx.category ? [`spend/${tx.category}`] : []} />
      </td>
      <td className={`${tab.num} ${tx.transfer ? tab.muted : tx.amount < 0 ? tab.neg : tab.pos}`}>{money(tx.amount, currency)}</td>
      <td className={tab.row}>
        <button onClick={() => unwrap(api.finance.transactions[':id'].$delete({ param: { id: tx.id } })).then(onChanged, fail)} aria-label="Delete">
          ×
        </button>
      </td>
    </tr>
  )
}

/** The month's money out and in per tag, a transaction under each of its tags (shown once something is tagged). */
function ByTag({ transactions }: { transactions: TransactionDTO[] }) {
  const rows = useMemo(() => {
    const m = new Map<string | null, { out: number; in: number }>()
    for (const t of transactions)
      for (const tag of t.tags.length ? t.tags : [null]) {
        const r = m.get(tag) ?? { out: 0, in: 0 }
        if (t.amount < 0) r.out -= t.amount
        else r.in += t.amount
        m.set(tag, r)
      }
    return [...m].sort(([a, x], [b, y]) => Number(a === null) - Number(b === null) || y.out - x.out)
  }, [transactions])
  if (!rows.some(([id]) => id)) return null
  return (
    <section className={tab.card}>
      <h3>By tag</h3>
      <ul className={styles.scheduled}>
        {rows.map(([id, r]) => (
          <li key={id ?? 'none'}>
            <span className={styles.payee}>
              <TagLabel tag={id} />
            </span>
            {r.in > 0 && <span className={tab.pos}>{money(r.in)}</span>}
            <b className={tab.neg}>{money(-r.out)}</b>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Scheduled({ list, accounts, onChanged }: { list: ScheduledPaymentDTO[]; accounts: AccountDTO[]; onChanged: () => void }) {
  const [editing, setEditing] = useState<ScheduledPaymentDTO | 'new' | null>(null)
  const t = today()
  const active = list.filter((s) => !s.archived)
  return (
    <section className={tab.card}>
      <h3>Scheduled payments</h3>
      {!active.length && <p className={tab.empty}>Rent, subscriptions, bills: add them to see what’s due.</p>}
      <ul className={styles.scheduled}>
        {active.map((s) => (
          <li key={s.id} className={s.nextDue < t ? styles.overdue : ''}>
            <span className={styles.due}>{s.nextDue <= t ? (s.nextDue < t ? 'overdue' : 'today') : formatJournalDate(s.nextDue).replace(/, \d{4}$/, '')}</span>
            <button className={`${styles.payee} ${styles.open}`} onClick={() => setEditing(s)} title={`${s.cadence}${s.category ? ` · ${s.category}` : ''} · click to edit`}>
              {s.payee}
            </button>
            <b>{money(s.amount)}</b>
            <span className={tab.row}>
              <button onClick={() => unwrap(api.finance.scheduled[':id'].paid.$post({ param: { id: s.id }, json: {} })).then(onChanged, fail)} title="Log it as paid today and move to the next due date">
                paid
              </button>
              <button onClick={() => unwrap(api.finance.scheduled[':id'].$delete({ param: { id: s.id } })).then(onChanged, fail)} aria-label="Delete">
                ×
              </button>
            </span>
          </li>
        ))}
      </ul>
      <div className={tab.toolbar}>
        <button onClick={() => setEditing('new')}>+ scheduled payment</button>
      </div>
      {editing && <ScheduledEditor payment={editing === 'new' ? null : editing} accounts={accounts} onClose={() => setEditing(null)} onSaved={onChanged} />}
    </section>
  )
}

function ScheduledEditor({ payment, accounts, onClose, onSaved }: { payment: ScheduledPaymentDTO | null; accounts: AccountDTO[]; onClose: () => void; onSaved: () => void }) {
  const [payee, setPayee] = useState(payment?.payee ?? '')
  const [amount, setAmount] = useState(payment ? typed(payment.amount) : '')
  const [income, setIncome] = useState((payment?.amount ?? -1) > 0)
  const [category, setCategory] = useState(payment?.category ?? '')
  const [cadence, setCadence] = useState<Cadence>(payment?.cadence ?? 'monthly')
  const [nextDue, setNextDue] = useState(payment?.nextDue ?? today())
  const [accountId, setAccountId] = useState(payment ? (payment.accountId ?? '') : (accounts[0]?.id ?? ''))
  const save = () => {
    const cents = toCents(amount)
    if (cents == null || !payee.trim()) return notify('A payment needs a payee and an amount')
    const body = { payee: payee.trim(), amount: income ? Math.abs(cents) : -Math.abs(cents), category, cadence, accountId: accountId || null }
    // The due date is sent only when it changed: setting it also sets the day of the month the payment falls on.
    const done = payment
      ? unwrap(api.finance.scheduled[':id'].$patch({ param: { id: payment.id }, json: { ...body, ...(nextDue !== payment.nextDue ? { nextDue } : {}) } }))
      : unwrap(api.finance.scheduled.$post({ json: { ...body, nextDue } }))
    done.then(() => {
      onSaved()
      onClose()
    }, fail)
  }
  return (
    <Modal title={payment ? 'Edit scheduled payment' : 'New scheduled payment'} onClose={onClose}>
      <div className={`${tab.form} ${styles.editor}`} onKeyDown={(e) => e.key === 'Enter' && save()}>
        <label className={tab.wide}>
          Payee
          <input autoFocus value={payee} onChange={(e) => setPayee(e.target.value)} />
        </label>
        <label>
          Amount
          <input value={amount} onChange={(e) => setAmount(e.target.value)} size={9} inputMode="decimal" />
        </label>
        <label>
          <span>
            <input type="checkbox" checked={income} onChange={(e) => setIncome(e.target.checked)} /> money in
          </span>
        </label>
        <label>
          Category
          <input value={category} onChange={(e) => setCategory(e.target.value)} size={12} list="finance-categories" />
        </label>
        <label>
          Every
          <select value={cadence} onChange={(e) => setCadence(e.target.value as Cadence)}>
            {CADENCES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          Next due
          <DateInput value={nextDue} onChange={(e) => setNextDue(e.target.value)} />
        </label>
        {accounts.length > 0 && (
          <label>
            Account
            <AccountSelect accounts={accounts} value={accountId} onChange={setAccountId} />
          </label>
        )}
      </div>
      <ModalActions>
        <button onClick={onClose}>Cancel</button>
        <button data-primary onClick={save}>
          {payment ? 'Save' : 'Add'}
        </button>
      </ModalActions>
    </Modal>
  )
}

function Accounts({ list, onChanged }: { list: AccountDTO[]; onChanged: () => void }) {
  const cur = useCurrency()
  const [name, setName] = useState('')
  const add = () => name.trim() && unwrap(api.finance.accounts.$post({ json: { name, currency: cur } })).then(() => (setName(''), onChanged()), fail)
  const setCurrency = (a: AccountDTO, code: string) => {
    code = code.trim().toUpperCase()
    if (code === a.currency) return
    if (!validCurrency(code)) return notify(`${code || 'That'} isn’t a currency code`)
    unwrap(api.finance.accounts[':id'].$patch({ param: { id: a.id }, json: { currency: code } })).then(onChanged, fail)
  }
  return (
    <section className={tab.card}>
      <h3>Accounts</h3>
      <ul className={styles.scheduled}>
        {list.map((a) => (
          <li key={a.id}>
            <span className={styles.payee}>{a.name}</span>
            <input
              className={styles.currency}
              key={a.currency}
              defaultValue={a.currency}
              maxLength={3}
              size={4}
              spellCheck={false}
              aria-label={`Currency of ${a.name}`}
              title="The currency this account is kept in: its amounts are shown in it, and totalled apart from other currencies"
              onBlur={(e) => (setCurrency(a, e.target.value), (e.target.value = a.currency))}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
            <span className={tab.row}>
              <button onClick={() => unwrap(api.finance.accounts[':id'].$delete({ param: { id: a.id } })).then(onChanged, fail)} aria-label="Delete">
                ×
              </button>
            </span>
          </li>
        ))}
      </ul>
      <div className={tab.form} onKeyDown={(e) => e.key === 'Enter' && add()}>
        <label className={tab.wide}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New account (e.g. Chequing)" />
        </label>
        <button onClick={add} disabled={!name.trim()}>
          Add
        </button>
      </div>
    </section>
  )
}

function ImportDialog({ accounts, onClose, onImported }: { accounts: AccountDTO[]; onClose: () => void; onImported: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? '')
  const [preview, setPreview] = useState<CsvPreview | null>(null)
  const [busy, setBusy] = useState(false)

  // Without a mapping the server reads the file as it sees fit (or as this account's last statement was read).
  const load = async (f: File | null, account = accountId, mapping?: CsvMapping) => {
    setFile(f)
    if (!mapping) setPreview(null)
    if (!f) return
    try {
      setPreview(await unwrap(api.finance.import.preview.$post({ form: { file: f, ...(account ? { accountId: account } : {}), ...(mapping ? { mapping: JSON.stringify(mapping) } : {}) } })))
    } catch (err) {
      fail(err as Error)
    }
  }
  const remap = (change: Partial<CsvMapping>) => preview && void load(file, accountId, { ...preview.mapping, ...change })
  const run = async () => {
    if (!file || !preview) return
    setBusy(true)
    try {
      const r = await unwrap(api.finance.import.$post({ form: { file, ...(accountId ? { accountId } : {}), mapping: JSON.stringify(preview.mapping) } }))
      inform(`Imported ${r.added} transaction(s)${r.duplicates ? `, ${r.duplicates} already there` : ''}${r.skipped ? `, ${r.skipped} line(s) unreadable` : ''}`)
      onImported()
      onClose()
    } catch (err) {
      fail(err as Error)
    } finally {
      setBusy(false)
    }
  }
  const fresh = preview?.rows.filter((r) => !r.duplicate).length ?? 0
  const m = preview?.mapping
  const split = m ? m.amount == null : false
  const column = (label: string, value: number | null, onPick: (i: number) => void) => (
    <label>
      {label}
      <select value={value ?? ''} onChange={(e) => onPick(Number(e.target.value))}>
        {value == null && <option value="">—</option>}
        {preview!.headers.map((h, i) => (
          <option key={i} value={i}>
            {h}
            {preview!.sample[0]?.[i] ? ` (${preview!.sample[0][i]!.slice(0, 18)})` : ''}
          </option>
        ))}
      </select>
    </label>
  )

  return (
    <Modal title="Import a bank statement" onClose={onClose}>
      <div className={`${tab.form} ${styles.import}`}>
        <label className={tab.wide}>
          Statement (CSV, OFX or QFX)
          <input type="file" accept=".csv,.ofx,.qfx,.qbo,text/csv" onChange={(e) => void load(e.target.files?.[0] ?? null)} />
        </label>
        {accounts.length > 0 && (
          <label>
            Account
            <select
              value={accountId}
              onChange={(e) => {
                setAccountId(e.target.value)
                void load(file, e.target.value)
              }}
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
              <option value="">No account</option>
            </select>
          </label>
        )}
      </div>
      {preview && m && (
        <>
          <div className={`${tab.form} ${styles.mapping}`} hidden={preview.ofx}>
            {column('Date', m.date, (date) => remap({ date }))}
            {column('Payee', m.description, (description) => remap({ description }))}
            {split ? (
              <>
                {column('Money out', m.debit, (debit) => remap({ debit }))}
                {column('Money in', m.credit, (credit) => remap({ credit }))}
              </>
            ) : (
              column('Amount', m.amount, (amount) => remap({ amount }))
            )}
            <label>
              Amounts
              <select value={split ? 'split' : 'one'} onChange={(e) => remap(e.target.value === 'split' ? { amount: null, debit: m.debit ?? m.amount ?? 0, credit: m.credit ?? m.amount ?? 0 } : { amount: m.amount ?? m.debit ?? 0, debit: null, credit: null })}>
                <option value="one">one column</option>
                <option value="split">out and in columns</option>
              </select>
            </label>
            <label>
              Dates
              <select value={m.order ?? 'mdy'} onChange={(e) => remap({ order: e.target.value as 'mdy' | 'dmy' })} title="How 03/04/2026 reads (dates written year first read the same either way)">
                <option value="mdy">month/day/year</option>
                <option value="dmy">day/month/year</option>
              </select>
            </label>
            <label>
              <span>
                <input type="checkbox" checked={!!m.flip} onChange={(e) => remap({ flip: e.target.checked })} /> spending is positive
              </span>
            </label>
            <label>
              <span>
                <input type="checkbox" checked={!!m.header} onChange={(e) => remap({ header: e.target.checked })} /> first row is a header
              </span>
            </label>
          </div>
          <p className={tab.muted}>
            {preview.remembered && 'Read like this account’s last statement. '}
            {fresh} new, {preview.rows.length - fresh} already imported{preview.skipped ? `, ${preview.skipped} unreadable` : ''}.
          </p>
          <div className={styles.previewTable}>
            <table className={tab.table}>
              <tbody>
                {preview.rows.slice(0, 200).map((r, i) => (
                  <tr key={i} className={r.duplicate ? styles.dup : ''}>
                    <td className={tab.time}>{r.date}</td>
                    <td className={tab.clip}>{r.payee}</td>
                    <td className={tab.muted}>{r.category}</td>
                    <td className={`${tab.num} ${r.amount < 0 ? tab.neg : tab.pos}`}>{money(r.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <ModalActions>
        <button onClick={onClose}>Cancel</button>
        <button data-primary onClick={run} disabled={busy || !fresh}>
          Import {fresh || ''}
        </button>
      </ModalActions>
    </Modal>
  )
}
