import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { jobs, type JobName, type Jobs } from './jobs.ts'

// Runs a job (jobs.ts) on a worker thread, so reading a big import doesn't freeze the window. One worker is started
// on first use and kept; jobs queue on it, which also keeps two big imports from running at once.
//
// The worker's file is worker.ts next to this one when run from source (`pnpm dev`: Node runs TypeScript as it is),
// and LOGTRACKER_JOBS_WORKER in the desktop app (the bundled worker, set by electron/main.ts). If a worker can't be
// started the job runs here, on the main thread, as it did before there were workers: slower to the eye, same result.

type Args<K extends JobName> = Parameters<Jobs[K]>
type Result<K extends JobName> = ReturnType<Jobs[K]>

interface Pending {
  resolve(v: unknown): void
  reject(err: Error): void
  inline(): unknown
}

let worker: Worker | undefined
let broken = false
let nextId = 0
const pending = new Map<number, Pending>()

function workerFile(): string | undefined {
  // Tests run jobs inline: they are small, and a thread per test file would only slow them down.
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return undefined
  const file = process.env.LOGTRACKER_JOBS_WORKER ?? fileURLToPath(new URL('./worker.ts', import.meta.url))
  return existsSync(file) ? file : undefined
}

function start(): Worker | undefined {
  if (worker || broken) return worker
  const file = workerFile()
  if (!file) return undefined
  try {
    const w = new Worker(file)
    w.unref() // never keeps the app from quitting
    w.on('message', (m: { id: number; ok: true; result: unknown } | { id: number; ok: false; message: string }) => {
      const p = pending.get(m.id)
      if (!p) return
      pending.delete(m.id)
      if (m.ok) p.resolve(m.result)
      else p.reject(new Error(m.message))
    })
    // The worker died (it could not load, or ran out of memory): what was waiting runs here instead.
    const fail = (why: string) => {
      if (worker !== w) return
      worker = undefined
      broken = true
      console.warn(`jobs worker stopped (${why}); running jobs on the main thread from now on`)
      for (const [id, p] of pending) {
        pending.delete(id)
        try {
          p.resolve(p.inline())
        } catch (err) {
          p.reject(err as Error)
        }
      }
    }
    w.on('error', (err) => fail((err as Error).message))
    w.on('exit', (code) => fail(`exit code ${code}`))
    worker = w
  } catch (err) {
    broken = true
    console.warn(`jobs worker could not start (${(err as Error).message}); running jobs on the main thread`)
  }
  return worker
}

export function runJob<K extends JobName>(name: K, ...args: Args<K>): Promise<Awaited<Result<K>>> {
  const inline = () => (jobs[name] as (...a: unknown[]) => unknown)(...args)
  return new Promise((resolve, reject) => {
    const w = start()
    if (!w) {
      try {
        resolve(inline() as Awaited<Result<K>>)
      } catch (err) {
        reject(err as Error)
      }
      return
    }
    const id = ++nextId
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, inline })
    // Copied, not transferred: if the worker dies the job still has its input to run here.
    w.postMessage({ id, name, args })
  })
}

/** Stops the worker (before quitting). */
export function stopJobs() {
  const w = worker
  worker = undefined
  void w?.terminate()
}
