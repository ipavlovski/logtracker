import { expect, test } from 'vitest'
import { wrapColumn } from './wrapIndent.ts'

test.each([
  ['', 0],
  ['plain text', 0],
  ['# Heading', 0],
  ['**bold** text', 0],
  ['-> arrow', 0],
  ['- item', 2],
  ['  - nested item', 4],
  ['  under an item', 2],
  ['10. numbered', 4],
  ['- [ ] to do', 6],
  ['> quoted', 2],
  ['\t- tabbed', 4],
  [' \t- tab after a space', 4],
  [' '.repeat(60) + 'deep', 24],
])('wrapped rows of %j start at column %i', (text, col) => {
  expect(wrapColumn(text, 2)).toBe(col)
})
