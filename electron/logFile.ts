import { app } from 'electron'
import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { format } from 'node:util'

// The installed app has no console: what the main process and the server log (imports, scans, errors) goes to
// userData/logs/main.log as well. At 2 MB the file becomes main.1.log (one older file is kept).

const MAX_BYTES = 2 * 1024 * 1024

export const logFile = () => path.join(app.getPath('userData'), 'logs', 'main.log')

export function startLogFile() {
  const file = logFile()
  try {
    mkdirSync(path.dirname(file), { recursive: true })
    if (existsSync(file) && statSync(file).size > MAX_BYTES) {
      const old = file.replace(/\.log$/, '.1.log')
      rmSync(old, { force: true })
      renameSync(file, old)
    }
  } catch {
    return // no log file is not a reason not to start
  }
  const write = (level: string, args: unknown[]) => {
    const line = format(...args)
    // Not the request log (the open window polls all day): it would push everything else out of the file.
    if (/^(<--|-->) /.test(line)) return
    try {
      appendFileSync(file, `${new Date().toISOString()} ${level} ${line}\n`)
    } catch {
      // disk full, file locked: the console still has it
    }
  }
  for (const level of ['log', 'warn', 'error'] as const) {
    const original = console[level].bind(console)
    console[level] = (...args: unknown[]) => {
      original(...args)
      write(level, args)
    }
  }
  console.log(`${app.getName()} ${app.getVersion()} starting`)
  // Logged instead of the default crash dialog for stray rejections; real start-up failures go through fatal().
  process.on('unhandledRejection', (err) => console.error('unhandled rejection:', err))
  process.on('uncaughtException', (err) => console.error('uncaught exception:', err))
}
