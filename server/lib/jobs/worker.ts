import { parentPort } from 'node:worker_threads'
import { jobs, type JobName } from './jobs.ts'

// The worker thread run.ts starts: one job per message, answered with its result or its error's message.

parentPort!.on('message', ({ id, name, args }: { id: number; name: JobName; args: unknown[] }) => {
  try {
    const result = (jobs[name] as (...a: unknown[]) => unknown)(...args)
    parentPort!.postMessage({ id, ok: true, result })
  } catch (err) {
    parentPort!.postMessage({ id, ok: false, message: (err as Error).message })
  }
})
