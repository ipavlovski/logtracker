import { describe, expect, it } from 'vitest'
import { splitYearJournal } from './yearJournal.ts'

const FILE = ['', '--------------------', 'JAN 1, 2026', '', '', 'TASKS:', '- drywall', '  - floors', '', '', '----------------------', 'Sep 2, 2026', '', 'second', '', 'Sep 3', 'not a day', '----------------------', 'JAN 1, 2026', 'again', '------------', 'a rule, not a day', '----------------------', 'FEB 30, 2026', 'no such day', '----------------------', 'Dec 22, 2026', '', ''].join('\r\n')

describe('splitYearJournal', () => {
  const { days, loose, preface } = splitYearJournal(FILE)

  it('splits on a line of dashes with a date under it, oldest day first', () => {
    expect(days.map((d) => d.date)).toEqual(['2026-01-01', '2026-09-02'])
  })

  it("keeps a day's text as written, without the blank lines around it", () => {
    expect(days[1]!.content).toBe('second\n\nSep 3\nnot a day')
  })

  it('joins the sections of a date that appears twice', () => {
    expect(days[0]).toEqual({ date: '2026-01-01', content: 'TASKS:\n- drywall\n  - floors\n\nagain\n------------\na rule, not a day\n----------------------\nFEB 30, 2026\nno such day', sections: 2 })
  })

  it('reports date lines that are not headings, and leaves out days without text', () => {
    expect(loose).toEqual([
      { line: 16, text: 'Sep 3' },
      { line: 24, text: 'FEB 30, 2026' },
    ])
    expect(preface).toBe('')
  })
})
