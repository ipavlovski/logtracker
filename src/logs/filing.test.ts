import { describe, expect, it } from 'vitest'
import { filedRange, paragraphAt, splitFiled } from './filing.ts'

describe('splitFiled', () => {
  it('takes the first line as the title, without its list or heading mark', () => {
    expect(splitFiled('TASKS:\n- drywall\n  - floors\n')).toEqual({ title: 'TASKS', content: '- drywall\n  - floors' })
    expect(splitFiled('\n## Well pump\n\ncall the driller')).toEqual({ title: 'Well pump', content: 'call the driller' })
    expect(splitFiled('3. In-floor heating design')).toEqual({ title: 'In-floor heating design', content: '' })
  })

  it('dedents what follows, and keeps a long first line as the note', () => {
    expect(splitFiled('- pump\n    42m\n      casing')).toEqual({ title: 'pump', content: '42m\n  casing' })
    const prose = 'x'.repeat(120)
    expect(splitFiled(`${prose}\nmore`)).toEqual({ title: '', content: `${prose}\nmore` })
  })
})

describe('filedRange', () => {
  const doc = 'one\n\ntwo\nlines\n\n\nthree'
  it('takes the blank lines after whole lines, so the text below moves up', () => {
    const r = filedRange(doc, 5, 14)
    expect(doc.slice(0, r.from) + doc.slice(r.to)).toBe('one\n\nthree')
  })
  it('takes the blank lines above the last lines of the text', () => {
    const r = filedRange(doc, 17, 22)
    expect(doc.slice(0, r.from) + doc.slice(r.to)).toBe('one\n\ntwo\nlines')
  })
  it('takes only the range inside a line', () => {
    expect(filedRange(doc, 6, 8)).toEqual({ from: 6, to: 8 })
  })
})

describe('paragraphAt', () => {
  const doc = 'one\n\ntwo\nlines\n\nthree'
  it('finds the lines around the caret up to the blank ones', () => {
    expect(paragraphAt(doc, 10)).toEqual({ from: 5, to: 14 })
    expect(paragraphAt(doc, 0)).toEqual({ from: 0, to: 3 })
    expect(paragraphAt(doc, doc.length)).toEqual({ from: 16, to: 21 })
    expect(paragraphAt(doc, 4)).toBeNull()
  })
})
