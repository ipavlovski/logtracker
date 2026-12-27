import { describe, expect, it } from 'vitest'
import { cleanProject, isUnderProject, projectLevels, projectTree, spellProject, subProjectRows, subProjects } from './projects.ts'

describe('projects', () => {
  it('keeps a path as typed, tidied', () => {
    expect(cleanProject('  Tidewater /  Quote   request / ')).toBe('Tidewater/Quote request')
    expect(cleanProject(' / ')).toBe('')
    expect(cleanProject(null)).toBe('')
  })

  it('splits a path into its levels', () => {
    expect(projectLevels('a/b/c')).toEqual([
      { name: 'a', path: 'a' },
      { name: 'b', path: 'a/b' },
      { name: 'c', path: 'a/b/c' },
    ])
    expect(isUnderProject('Tidewater/quote', 'tidewater')).toBe(true)
    expect(isUnderProject('Tidewaterfront', 'tidewater')).toBe(false)
  })

  it('spells the levels there are as they are', () => {
    expect(spellProject('tidewater/QUOTE/new', ['Tidewater/quote', 'Shed'])).toBe('Tidewater/quote/new')
    expect(spellProject('tide', ['Tidewater'])).toBe('tide')
  })

  it('lists every level, with its subtree counted', () => {
    const tree = projectTree([
      { name: 'tidewater/quote', active: 2, archived: 1 },
      { name: 'Tidewater', active: 1, archived: 0 },
      { name: 'shed', active: 4, archived: 0 },
    ])
    expect(tree).toEqual([
      { name: 'shed', active: 4, archived: 0 },
      { name: 'tidewater', active: 3, archived: 1 },
      { name: 'tidewater/quote', active: 2, archived: 1 },
    ])
  })

  it('lists the sub-projects at every depth, by their path under it', () => {
    const all = ['Tidewater', 'Tidewater/quote', 'Tidewater/quote/roof', 'Tidewaterfront/dock'].map((name) => ({ name }))
    expect(subProjects(all, 'tidewater').map((p) => p.label)).toEqual(['quote', 'quote/roof'])
    expect(subProjects(all, 'Tidewater/quote/roof')).toEqual([])
  })

  it('puts each depth of sub-projects on its own row, with the number directly under each', () => {
    const all = ['T', 'T/a', 'T/a/x', 'T/a/x/deep', 'T/a/y', 'T/ab', 'T/b', 'T/b/z'].map((name) => ({ name }))
    expect(subProjectRows(all, 't').map((row) => row.map((p) => [p.label, p.nested]))).toEqual([
      [['a', 2], ['ab', 0], ['b', 1]],
      [['a/x', 1], ['a/y', 0], ['b/z', 0]],
      [['a/x/deep', 0]],
    ])
    expect(subProjectRows(all, 'T/b/z')).toEqual([])
  })
})
