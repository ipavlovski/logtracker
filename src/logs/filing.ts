// Filing: text taken out of a day's raw notes becomes an entry. Its first line is the title, the rest the first node.

const MARKER = /^\s*(#{1,6}\s+|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/
const LONG_TITLE = 100

/** Removes the indentation every non-blank line shares. */
function dedent(lines: string[]): string[] {
  const pad = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^[ \t]*/)![0].length))
  return Number.isFinite(pad) ? lines.map((l) => l.slice(pad)) : lines
}

export function splitFiled(text: string): { title: string; content: string } {
  const lines = text.replace(/\s+$/, '').split('\n')
  while (lines.length && !lines[0]!.trim()) lines.shift()
  const title = (lines[0] ?? '').replace(MARKER, '').trim().replace(/:$/, '')
  // A line of prose is no title: the text is the note.
  if (title.length > LONG_TITLE) return { title: '', content: dedent(lines).join('\n') }
  const rest = lines.slice(1)
  while (rest.length && !rest[0]!.trim()) rest.shift()
  return { title, content: dedent(rest).join('\n') }
}

/**
 * What to take out of `doc` when [from, to) was filed: the range, and when it is whole lines, the blank lines after
 * it too (the text below moves up to where it started).
 */
export function filedRange(doc: string, from: number, to: number): { from: number; to: number } {
  const wholeLines = (from === 0 || doc[from - 1] === '\n') && (to === doc.length || doc[to] === '\n')
  if (!wholeLines) return { from, to }
  let end = to
  while (doc[end] === '\n') end++
  // Filed from the end: the blank lines above it go instead.
  if (end === doc.length) while (from > 0 && doc[from - 1] === '\n') from--
  return { from, to: end }
}

/** [from, to) without the blank lines and spaces at its ends (a selection dragged past the text). */
export function trimRange(doc: string, from: number, to: number): { from: number; to: number } {
  while (from < to && /\s/.test(doc[to - 1]!)) to--
  while (from < to && doc[from] === '\n') from++
  return { from, to }
}

/** The run of non-blank lines around `pos` (a paragraph), or null on a blank line. */
export function paragraphAt(doc: string, pos: number): { from: number; to: number } | null {
  const lineStart = (p: number) => doc.lastIndexOf('\n', p - 1) + 1
  const lineEnd = (p: number) => (doc.indexOf('\n', p) < 0 ? doc.length : doc.indexOf('\n', p))
  let from = lineStart(pos)
  let to = lineEnd(pos)
  if (!doc.slice(from, to).trim()) return null
  while (from > 0 && doc.slice(lineStart(from - 1), from - 1).trim()) from = lineStart(from - 1)
  while (to < doc.length && doc.slice(to + 1, lineEnd(to + 1)).trim()) to = lineEnd(to + 1)
  return { from, to }
}
