import { claudeSessionKey } from '../settings.ts'
import { isRetryableStatus, RetryableError, retryAfter, withRetry } from '../http.ts'
import { saveImage, storedImage } from '../images.ts'
import { imageFiles, isClaudeConversation, type ClaudeConversation } from './claudeConversation.ts'

// Live sync of claude.ai chats (what Claude Desktop shows: it keeps nothing on disk). There is no sign-in here:
// the requests carry claude.ai's `sessionKey` cookie, pasted once into the settings (or CLAUDE_SESSION_KEY), until
// claude.ai ends that session and a new one is pasted.
//
// claude.ai's internal API is undocumented and unversioned; the endpoints below are the ones claude.ai's own
// page calls. Shapes accepted for the conversation list: a bare array, or { data: [...] } (a paged answer).

const ORIGIN = 'https://claude.ai'
// claude.ai sits behind Cloudflare, which turns away clients that don't look like a browser.
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36'

/** A claude.ai session. */
export interface ClaudeWebClient {
  /** The account's organization that holds its chats; null when signed out. */
  org(): Promise<string | null>
  /** GET https://claude.ai + path as JSON. Throws NotSignedInError (401/403) and RetryableError (429/5xx). */
  getJson(path: string): Promise<unknown>
  /** GET https://claude.ai + path as bytes (a file), with its content type; errors as getJson. */
  getBytes(path: string): Promise<{ bytes: Buffer; type: string }>
}

export class NotSignedInError extends Error {
  constructor() {
    super('claude.ai session expired: paste a new session key in Settings')
  }
}

export { RetryableError }

/** A client for one session key. */
export function cookieClient(sessionKey: string, fetchFn: typeof fetch = fetch): ClaudeWebClient {
  let org: Promise<string | null> | undefined
  const get = async (path: string, accept: string) => {
    const res = await fetchFn(ORIGIN + path, { headers: { accept, cookie: `sessionKey=${sessionKey}`, 'user-agent': USER_AGENT } })
    if (res.headers.get('cf-mitigated') === 'challenge') throw new Error('claude.ai asked for a browser check (Cloudflare); try again later, or import an export')
    if (res.status === 401 || res.status === 403) throw new NotSignedInError()
    if (isRetryableStatus(res.status)) throw new RetryableError(`claude.ai answered HTTP ${res.status}`, retryAfter(res))
    if (!res.ok) throw new Error(`claude.ai answered HTTP ${res.status}`)
    return res
  }
  const getJson = async (path: string) => (await get(path, 'application/json')).json()
  return {
    getJson,
    getBytes: async (path) => {
      const res = await get(path, 'image/*,*/*')
      return { bytes: Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') ?? '' }
    },
    org: () =>
      (org ??= getJson('/api/organizations').then(
        (list) => {
          const orgs = (Array.isArray(list) ? list : []) as { uuid?: unknown; capabilities?: unknown }[]
          const chat = orgs.find((o) => Array.isArray(o.capabilities) && o.capabilities.includes('chat')) ?? orgs[0]
          return typeof chat?.uuid === 'string' ? chat.uuid : null
        },
        (err) => {
          org = undefined
          if (err instanceof NotSignedInError) return null
          throw err
        },
      )),
  }
}

let override: ClaudeWebClient | null | undefined
let cached: { key: string; client: ClaudeWebClient } | undefined

/** Tests put a fake client in place (null: none); undefined goes back to the settings' key. */
export function setClaudeWeb(c: ClaudeWebClient | null | undefined) {
  override = c
}

function current(): ClaudeWebClient | undefined {
  if (override !== undefined) return override ?? undefined
  const key = claudeSessionKey()
  if (!key) return undefined
  if (cached?.key !== key) cached = { key, client: cookieClient(key) }
  return cached.client
}

/** Signed in to claude.ai; undefined when no session key is set. */
export async function claudeWebConnected(): Promise<boolean | undefined> {
  const client = current()
  if (!client) return undefined
  return (await client.org().catch(() => null)) !== null
}

export interface ListedConversation {
  uuid: string
  name: string
  updatedAt: string
}

const PAGE = 100
const MAX_PAGES = 200

/** Every conversation of the signed-in account, newest first as claude.ai lists them; null when not connected. */
export async function listConversations(): Promise<{ org: string; list: ListedConversation[] } | null> {
  const client = current()
  const org = client && (await client.org())
  if (!client || !org) return null
  const out = new Map<string, ListedConversation>()
  for (let page = 0, offset = 0; page < MAX_PAGES; page++) {
    const res = await withRetry(() => client.getJson(`/api/organizations/${org}/chat_conversations?limit=${PAGE}&offset=${offset}`))
    const items = Array.isArray(res) ? res : Array.isArray((res as { data?: unknown })?.data) ? (res as { data: unknown[] }).data : null
    if (!items) throw new Error('unexpected answer listing conversations (claude.ai’s API may have changed)')
    let fresh = 0
    for (const it of items as Record<string, unknown>[]) {
      if (typeof it?.uuid !== 'string' || out.has(it.uuid)) continue
      fresh++
      out.set(it.uuid, { uuid: it.uuid, name: typeof it.name === 'string' ? it.name : '', updatedAt: typeof it.updated_at === 'string' ? it.updated_at : '' })
    }
    offset += items.length
    // The last page: has_more says so, or else a short page; or one with nothing new (paging ignored).
    const more = (res as { has_more?: unknown }).has_more
    if (!fresh || (typeof more === 'boolean' ? !more : items.length < PAGE)) break
  }
  return { org, list: [...out.values()] }
}

/**
 * Downloads the images pasted into a conversation's prompts (each once: one already stored is not fetched again).
 * Returns the stored file name by claude.ai file id, and what could not be fetched.
 */
export async function fetchImages(org: string, c: ClaudeConversation): Promise<{ images: Map<string, string>; failed: string[] }> {
  const client = current()
  const images = new Map<string, string>()
  const failed: string[] = []
  if (!client) return { images, failed }
  for (const f of imageFiles(c)) {
    const key = `claude.ai:${f.id}`
    const stored = storedImage(key)
    if (stored) {
      images.set(f.id, stored)
      continue
    }
    // Only claude.ai's own paths: the session cookie goes nowhere else.
    const url = f.url?.startsWith(ORIGIN + '/') ? f.url.slice(ORIGIN.length) : f.url
    const path = url?.startsWith('/api/') ? url : `/api/${org}/files/${f.id}/preview`
    try {
      const { bytes, type } = await withRetry(() => client.getBytes(path))
      const name = saveImage(bytes, type, key)
      if (name) images.set(f.id, name)
      else failed.push(`${f.name}: not an image claude.ai sent (${type || 'no type'})`)
    } catch (err) {
      // A refused file (even 401/403) only loses that image: an ended session shows on the next conversation.
      failed.push(`${f.name}: ${err instanceof NotSignedInError ? 'claude.ai refused it' : (err as Error).message}`)
    }
  }
  return { images, failed }
}

/** One conversation with every message and tool call. */
export async function fetchConversation(org: string, uuid: string): Promise<ClaudeConversation> {
  const client = current()
  if (!client) throw new NotSignedInError()
  const data = await withRetry(() => client.getJson(`/api/organizations/${org}/chat_conversations/${uuid}?tree=true&rendering_mode=messages&render_all_tools=true`))
  if (!isClaudeConversation(data)) throw new Error('unexpected answer: no chat_messages (claude.ai’s API may have changed)')
  return data
}
