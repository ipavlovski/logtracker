import { cleanProject } from './logs/projects.ts'
import { isUnder, normalizeTag } from './logs/tags.ts'

// An entry of the Logs whose title starts with "TASK:", "NEXT:" (up next) or "DONE:" is a task too: the Tasks tab lists
// it with its own.

export const TASK_WORDS = ['TASK', 'NEXT', 'DONE'] as const
export type TaskWord = (typeof TASK_WORDS)[number]

const PREFIX = /^(TASK|NEXT|DONE):(?:\s+|$)/

/** The word that makes the title a task's; null when it isn't one's. */
export const taskWord = (title: string) => (PREFIX.exec(title)?.[1] ?? null) as TaskWord | null
/** What a task is filtered by: one ticked is DONE, whatever its title says. */
export const taskState = (t: { word: TaskWord; done: boolean }): TaskWord => (t.done ? 'DONE' : t.word === 'NEXT' ? 'NEXT' : 'TASK')
/** The title without its "TASK: " (or "NEXT: ", "DONE: "). */
export const taskText = (title: string) => title.replace(PREFIX, '').trimEnd()
export const taskTitle = (text: string, word: TaskWord = 'TASK') => `${word}: ${text.trim()}`

// Tasks from before they had a project say it with a tag, "project/house".

const PROJECT_TAG = 'project'
const isProjectTag = (tag: string) => tag !== PROJECT_TAG && isUnder(tag, PROJECT_TAG)

/** The project the tags name, if any. */
export const projectOfTags = (tags: string[]): string | null => cleanProject(tags.find(isProjectTag)?.slice(PROJECT_TAG.length + 1)) || null
export const withoutProjectTags = (tags: string[]) => tags.filter((t) => !isProjectTag(t))

/** The tags that say no more than the project does: shown as the project, not twice. */
export const tagsSayingProject = (tags: string[], project: string | null) => (project ? tags.filter((t) => t === normalizeTag(`${PROJECT_TAG}/${project}`)) : [])
