import { describe, expect, it } from 'vitest'
import type { ProgressItem } from '../shared/types.ts'
import { groupProgress, progressRows } from './progress.ts'

const item = (id: string, tag: string | null, date: string, kind: ProgressItem['kind'] = 'task'): ProgressItem => ({ id, tag, date, kind, text: id })

describe('progress', () => {
  it('groups by tag, then by day, tasks before notes', () => {
    const map = groupProgress([item('n', 'a', '2026-09-06', 'note'), item('t1', 'a', '2026-09-06'), item('t2', 'b', '2026-09-04'), item('t3', 'a', '2026-09-05')])
    expect([...map.keys()].sort()).toEqual(['a', 'b'])
    expect(map.get('a')!.get('2026-09-06')!.map((i) => i.id)).toEqual(['t1', 'n'])
    expect([...map.get('b')!.keys()]).toEqual(['2026-09-04'])
  })

  it('lists the rows by name, the untagged one last', () => {
    expect(progressRows(groupProgress([item('1', null, '2026-09-06'), item('2', 'b', '2026-09-06'), item('3', 'a', '2026-09-06')]))).toEqual(['a', 'b', ''])
  })
})
