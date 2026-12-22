import { isIsoDate } from '../dates.ts'

// A journal kept as one text file per year: each day starts with a line of dashes and, under it, the day's date
// ("JAN 26, 2026", "Sep 1, 2026"). Split into the days' texts, to import as their raw notes.

export interface JournalDay {
  date: string // YYYY-MM-DD
  content: string
  /** How many sections of the file carry this date (their texts are joined, in file order). */
  sections: number
}

export interface YearJournal {
  /** Days that have text, oldest first. */
  days: JournalDay[]
  /** Lines that read as a date without the dashes above them (1-based line numbers): left in their day's text. */
  loose: { line: number; text: string }[]
  /** Text above the first day, if any: not imported. */
  preface: string
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const RULE = /^-{10,}\s*$/
const HEADING = /^([A-Za-z]{3,9})\.? (\d{1,2}), (\d{4})\s*$/
const DATE_LIKE = /^([A-Za-z]{3,9})\.? \d{1,2}(, ?\d{4})?\s*$/

const monthOf = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase())

function headingDate(line: string | undefined): string | null {
  const m = line?.match(HEADING)
  if (!m || monthOf(m[1]!) < 0) return null
  const date = `${m[3]}-${String(monthOf(m[1]!) + 1).padStart(2, '0')}-${m[2]!.padStart(2, '0')}`
  return isIsoDate(date) ? date : null
}

/** The lines without the blank ones at either end. */
function body(lines: string[]): string {
  let a = 0
  let b = lines.length
  while (a < b && !lines[a]!.trim()) a++
  while (b > a && !lines[b - 1]!.trim()) b--
  return lines.slice(a, b).join('\n')
}

export function splitYearJournal(text: string): YearJournal {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n?|\n/)
  const sections: { date: string | null; lines: string[] }[] = [{ date: null, lines: [] }]
  const loose: YearJournal['loose'] = []
  for (let i = 0; i < lines.length; i++) {
    const date = RULE.test(lines[i]!) ? headingDate(lines[i + 1]) : null
    if (date) {
      sections.push({ date, lines: [] })
      i++ // the date line
      continue
    }
    if (DATE_LIKE.test(lines[i]!) && monthOf(lines[i]!.match(DATE_LIKE)![1]!) >= 0) loose.push({ line: i + 1, text: lines[i]!.trim() })
    sections.at(-1)!.lines.push(lines[i]!)
  }

  const byDate = new Map<string, JournalDay>()
  for (const s of sections) {
    const content = body(s.lines)
    if (!s.date || !content) continue
    const day = byDate.get(s.date)
    if (day) byDate.set(s.date, { date: s.date, content: `${day.content}\n\n${content}`, sections: day.sections + 1 })
    else byDate.set(s.date, { date: s.date, content, sections: 1 })
  }
  return { days: [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1)), loose, preface: body(sections[0]!.lines) }
}
