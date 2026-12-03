import { randomUUID } from 'node:crypto'

// claude.ai answers only browsers: Cloudflare turns away this server's own requests with a browser check, whatever
// session key they carry. Logtracker (../logtracker, a desktop app on Windows) is signed in to claude.ai in its own
// browser session, so it fetches for ai-lib. It can reach this server but not the other way round (WSL), so
// it asks: it long-polls GET /api/claude-relay/next for requests, fetches each from claude.ai, and posts the answer to
// POST /api/claude-relay/result. Logtracker polls only while it is signed in, so a recent poll means connected.

export type RelayKind = 'json' | 'bytes'

/** A request handed to Logtracker: GET https://claude.ai + path. */
export interface RelayRequest {
  id: string
  path: string
  kind: RelayKind
}

/** Logtracker's answer: claude.ai's response (body base64), or why it couldn't fetch it. */
export interface RelayAnswer {
  id: string
  status?: number
  type?: string
  /** Cloudflare's browser check (cf-mitigated: challenge). */
  challenge?: boolean
  retryAfter?: number
  body?: string
  error?: string
}

export class RelayTimeoutError extends Error {}

interface Pending extends RelayRequest {
  resolve: (a: RelayAnswer) => void
  reject: (e: Error) => void
  timer: NodeJS.Timeout
}

const BATCH = 6
// A poll that ended this long ago still counts as connected (Logtracker polls again right away).
const SEEN_MS = 60_000
export const relayTiming = { answerMs: 90_000 }

const queue: Pending[] = []
const open = new Map<string, Pending>()
let pollers: ((given: Pending[]) => void)[] = []
let lastSeen = 0

/** Logtracker is polling (signed in to claude.ai and able to reach this server). */
export const relayConnected = () => pollers.length > 0 || Date.now() - lastSeen < SEEN_MS

function flush() {
  while (queue.length && pollers.length) pollers.shift()!(queue.splice(0, BATCH))
}

/** Asks Logtracker to GET a claude.ai path; rejects with RelayTimeoutError when no answer comes. */
export function relayFetch(path: string, kind: RelayKind): Promise<RelayAnswer> {
  if (!relayConnected()) return Promise.reject(new Error('Logtracker isn’t connected (not running, or not signed in to claude.ai)'))
  return new Promise((resolve, reject) => {
    const id = randomUUID()
    const timer = setTimeout(() => {
      open.delete(id)
      const i = queue.findIndex((p) => p.id === id)
      if (i >= 0) queue.splice(i, 1)
      reject(new RelayTimeoutError('Logtracker didn’t answer'))
    }, relayTiming.answerMs)
    const p: Pending = { id, path, kind, resolve, reject, timer }
    open.set(id, p)
    queue.push(p)
    flush()
  })
}

/** Logtracker's poll: the waiting requests, or none after waitMs (or when it hangs up). */
export function nextRequests(waitMs: number, signal?: AbortSignal): Promise<RelayRequest[]> {
  lastSeen = Date.now()
  return new Promise((resolve) => {
    const give = (given: Pending[]) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', hangUp)
      lastSeen = Date.now()
      resolve(given.map(({ id, path, kind }) => ({ id, path, kind })))
    }
    const hangUp = () => {
      pollers = pollers.filter((g) => g !== give)
      give([])
    }
    const timer = setTimeout(hangUp, waitMs)
    signal?.addEventListener('abort', hangUp)
    pollers.push(give)
    flush()
  })
}

/** An answer from Logtracker; false when nothing waits for it (it came too late). */
export function deliver(a: RelayAnswer): boolean {
  const p = open.get(a.id)
  if (!p) return false
  open.delete(a.id)
  clearTimeout(p.timer)
  p.resolve(a)
  return true
}
