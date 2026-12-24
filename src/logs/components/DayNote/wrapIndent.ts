import { RangeSetBuilder, type Extension } from '@codemirror/state'
import { Decoration, type DecorationSet, type EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'

// Wrapped lines keep their indent: the rows after the first start under the line's text, past its indentation and
// its list or quote marker. The font is monospace, so the indent is a number of characters.

/** The deepest indent kept, so a deeply indented line still has room for its text. */
const MAX = 24

const PREFIX = /^\s*(?:>\s*)*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/

/** The column a line's wrapped rows start at. */
export function wrapColumn(text: string, tabSize: number): number {
  let col = 0
  for (const ch of PREFIX.exec(text)![0]) col += ch === '\t' ? tabSize - (col % tabSize) : 1
  return Math.min(col, MAX)
}

// The 14px is the padding every line has (THEME in editor.ts).
const DECORATIONS = Array.from({ length: MAX + 1 }, (_, n) => Decoration.line({ attributes: { style: `padding-left: calc(14px + ${n}ch); text-indent: -${n}ch` } }))

function build(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  const { doc, tabSize } = view.state
  let last = -1
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to; ) {
      const line = doc.lineAt(pos)
      const col = line.from > last ? wrapColumn(line.text, tabSize) : 0
      if (col) builder.add(line.from, line.from, DECORATIONS[col]!)
      last = Math.max(last, line.from)
      pos = line.to + 1
    }
  }
  return builder.finish()
}

export const wrapIndent: Extension = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = build(view)
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged) this.decorations = build(u.view)
    }
  },
  { decorations: (p) => p.decorations },
)
