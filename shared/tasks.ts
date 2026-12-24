import { cleanProject } from './logs/projects.ts'
import { isUnder, normalizeTag } from './logs/tags.ts'

// An entry of the Logs whose title starts with "TASK:" is a task too: the Tasks tab lists it with its own.

const PREFIX = /^TASK:(?:\s+|$)/

export const isTaskTitle = (title: string) => PREFIX.test(title)
/** The title without its "TASK: ". */
export const taskText = (title: string) => title.replace(PREFIX, '').trimEnd()
export const taskTitle = (text: string) => `TASK: ${text.trim()}`

// Tasks from before they had a project say it with a tag, "project/house".

const PROJECT_TAG = 'project'
const isProjectTag = (tag: string) => tag !== PROJECT_TAG && isUnder(tag, PROJECT_TAG)

/** The project the tags name, if any. */
export const projectOfTags = (tags: string[]): string | null => cleanProject(tags.find(isProjectTag)?.slice(PROJECT_TAG.length + 1)) || null
export const withoutProjectTags = (tags: string[]) => tags.filter((t) => !isProjectTag(t))

/** The tags that say no more than the project does: shown as the project, not twice. */
export const tagsSayingProject = (tags: string[], project: string | null) => (project ? tags.filter((t) => t === normalizeTag(`${PROJECT_TAG}/${project}`)) : [])
