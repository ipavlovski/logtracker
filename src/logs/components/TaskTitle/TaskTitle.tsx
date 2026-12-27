import type { ReactNode } from 'react'
import { taskWord, type TaskWord } from '../../../../shared/tasks.ts'
import { mark } from '../Markdown/Markdown.tsx'
import styles from './TaskTitle.module.css'

/** The class that gives a task's word (TASK, NEXT, DONE) its colour. */
export const wordClass = (word: TaskWord) => `${styles.word} ${styles[word]}`

/** An entry's title with what matches `q` marked, and the word that makes it a task, if any, in its colour. */
export function markTitle(title: string, q: string): ReactNode {
  const word = taskWord(title)
  // A search that may run over the word's end is marked in one piece.
  if (!word || q.includes(':')) return mark(title, q)
  const end = word.length + 1
  return (
    <>
      <span className={wordClass(word)}>{mark(title.slice(0, end), q)}</span>
      {mark(title.slice(end), q)}
    </>
  )
}
