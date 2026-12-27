import { expect, test } from 'vitest'
import { projectOfTags, tagsSayingProject, taskState, taskText, taskTitle, taskWord, withoutProjectTags } from './tasks.ts'

test('a title that starts with "TASK:", "NEXT:" or "DONE:" is a task', () => {
  expect(['TASK: Clean up', 'TASK:', 'TASK: ', 'NEXT: Clean up', 'DONE: Clean up'].map(taskWord)).toEqual(['TASK', 'TASK', 'TASK', 'NEXT', 'DONE'])
  expect(['Clean up', 'A TASK: no', 'Task: no', 'TASK:no', 'TASKS: no', 'NEXT step', 'Done: no'].some(taskWord)).toBe(false)
  expect(taskText('TASK:  Clean up')).toBe('Clean up')
  expect(taskText(taskTitle(' Clean up '))).toBe('Clean up')
  expect(taskWord(taskTitle(''))).toBe('TASK')
  expect(taskTitle(taskText('NEXT: Clean up'), 'NEXT')).toBe('NEXT: Clean up')
})

test('a ticked task is DONE, whatever its title says', () => {
  expect(taskState({ word: 'NEXT', done: false })).toBe('NEXT')
  expect(taskState({ word: 'NEXT', done: true })).toBe('DONE')
  // Just reopened, its title not changed yet.
  expect(taskState({ word: 'DONE', done: false })).toBe('TASK')
})

test('a project tag names the project', () => {
  expect(projectOfTags(['bim', 'project/tidewater/quote'])).toBe('tidewater/quote')
  expect(projectOfTags(['bim', 'project', 'projects/x'])).toBeNull()
  expect(withoutProjectTags(['bim', 'project/x'])).toEqual(['bim'])
  expect(tagsSayingProject(['bim', 'project/x', 'project/y'], 'X')).toEqual(['project/x'])
})
