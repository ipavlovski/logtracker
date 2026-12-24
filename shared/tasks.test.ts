import { expect, test } from 'vitest'
import { isTaskTitle, projectOfTags, tagsSayingProject, taskText, taskTitle, withoutProjectTags } from './tasks.ts'

test('a title that starts with "TASK:" is a task', () => {
  expect(['TASK: Clean up', 'TASK:', 'TASK: '].every(isTaskTitle)).toBe(true)
  expect(['Clean up', 'A TASK: no', 'Task: no', 'TASK:no', 'TASKS: no'].some(isTaskTitle)).toBe(false)
  expect(taskText('TASK:  Clean up')).toBe('Clean up')
  expect(taskText(taskTitle(' Clean up '))).toBe('Clean up')
  expect(isTaskTitle(taskTitle(''))).toBe(true)
})

test('a project tag names the project', () => {
  expect(projectOfTags(['bim', 'project/tidewater/quote'])).toBe('tidewater/quote')
  expect(projectOfTags(['bim', 'project', 'projects/x'])).toBeNull()
  expect(withoutProjectTags(['bim', 'project/x'])).toEqual(['bim'])
  expect(tagsSayingProject(['bim', 'project/x', 'project/y'], 'X')).toEqual(['project/x'])
})
