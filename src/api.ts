import { hc } from 'hono/client'
import type { AppType } from '../server/app.ts'

/** Set by state/history.ts: which tab a change belongs to, and what to do when the server made an undo step of it. */
export const undoHooks = {
  scope: (): string => '',
  onStep: (_label: string, _toast: boolean): void => {},
}

// Every request names the open tab, so the server files a change under that tab's undo stack; its answer says when
// it recorded a step (server/routes/undo.ts).
const send: typeof fetch = async (input, init) => {
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
  const scope = undoHooks.scope()
  if (scope) headers.set('x-undo-scope', scope)
  const res = await fetch(input, { ...init, headers })
  const label = res.headers.get('x-undo')
  if (label) undoHooks.onStep(decodeURIComponent(label), res.headers.has('x-undo-toast'))
  return res
}

export const api = hc<AppType>('/', { fetch: send }).api

/** Awaits an RPC call, throwing the server's `{ error }` message on non-2xx responses. */
export async function unwrap<R extends { ok: boolean; status: number; json(): Promise<unknown> }>(p: Promise<R>): Promise<Awaited<ReturnType<R['json']>>> {
  const res = await p
  if (!res.ok) {
    let message = `HTTP ${res.status}`
    try {
      message = ((await res.json()) as { error?: string }).error ?? message
    } catch {
      // not JSON
    }
    throw new Error(message)
  }
  return res.json() as Promise<Awaited<ReturnType<R['json']>>>
}
