import { BrowserWindow, net, session, shell, type Cookie, type Session } from 'electron'
import { NotSignedInError, RetryableError, type ClaudeWebClient } from '../server/lib/ai/claudeWeb.ts'

// claude.ai sign-in for live chat sync (server/lib/ai/claudeWeb.ts). The session lives in its own partition, apart
// from the app's pages, and persists, so one sign-in lasts until claude.ai ends it. Requests go through Chromium's
// network stack (session.fetch) with that session's cookies, as claude.ai's own page would send them.

const ORIGIN = 'https://claude.ai'
const PARTITION = 'persist:claude-web'
// Where the sign-in may go inside the window; anything else opens in the browser.
const SIGN_IN_HOSTS = [/(^|\.)claude\.ai$/, /(^|\.)anthropic\.com$/, /^accounts\.google\.com$/, /^appleid\.apple\.com$/]

let ses: Session | undefined

/** The partition, with Electron and the app left out of the user agent (claude.ai and Google treat it as a browser). */
function claudeSession(): Session {
  if (ses) return ses
  ses = session.fromPartition(PARTITION)
  ses.setUserAgent(ses.getUserAgent().replace(/ (Electron|logtracker\w*)\/\S+/gi, ''))
  return ses
}

async function cookie(name: string): Promise<string | null> {
  const [c] = await claudeSession().cookies.get({ url: ORIGIN, name })
  return c?.value ? decodeURIComponent(c.value) : null
}

/** Signed in: claude.ai's session cookie, and the organization its page last used. */
async function signedInOrg(): Promise<string | null> {
  return (await cookie('sessionKey')) ? cookie('lastActiveOrg') : null
}

export const claudeWebClient: ClaudeWebClient = {
  org: signedInOrg,
  async getJson(path) {
    const res = await claudeSession().fetch(ORIGIN + path, { headers: { accept: 'application/json' } })
    if (res.headers.get('cf-mitigated') === 'challenge') throw new Error('claude.ai asked for a browser check: connect claude.ai again')
    if (res.status === 401 || res.status === 403) throw new NotSignedInError()
    if (res.status === 429 || res.status >= 500) throw new RetryableError(`claude.ai answered HTTP ${res.status}`, Number(res.headers.get('retry-after')) || undefined)
    if (!res.ok) throw new Error(`claude.ai answered HTTP ${res.status}`)
    return res.json()
  },
}

const allowed = (url: string) => {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && SIGN_IN_HOSTS.some((h) => h.test(u.hostname))
  } catch {
    return false
  }
}

let open: Promise<boolean> | undefined

/** Shows claude.ai's sign-in; resolves true once signed in (the window then closes), false if it is closed first. */
export function connectClaude(parent?: BrowserWindow): Promise<boolean> {
  return (open ??= signIn(parent).finally(() => (open = undefined)))
}

function signIn(parent?: BrowserWindow): Promise<boolean> {
  const s = claudeSession()
  return new Promise((resolve) => {
    const w = new BrowserWindow({
      width: 1000,
      height: 820,
      parent,
      title: 'Connect claude.ai',
      autoHideMenuBar: true,
      backgroundColor: '#282c34',
      webPreferences: { session: s, contextIsolation: true, sandbox: true, nodeIntegration: false },
    })
    let done = false
    const finish = (ok: boolean) => {
      if (done) return
      done = true
      s.cookies.off('changed', onCookie)
      resolve(ok)
      if (!w.isDestroyed()) w.close()
    }
    // Signed in once claude.ai's page has picked an organization (it sets the cookie after sign-in).
    const onCookie = (_e: unknown, c: Cookie, _cause: string, removed: boolean) => {
      if (removed || c.name !== 'lastActiveOrg' || !/claude\.ai$/.test(c.domain ?? '')) return
      void signedInOrg().then((org) => org && finish(true))
    }
    s.cookies.on('changed', onCookie)
    w.on('closed', () => void signedInOrg().then((org) => finish(!!org)))

    w.webContents.on('will-navigate', (e, url) => {
      if (allowed(url)) return
      e.preventDefault()
      if (/^https?:/.test(url)) void shell.openExternal(url)
    })
    w.webContents.setWindowOpenHandler(({ url }) => {
      if (allowed(url)) return { action: 'allow' }
      if (/^https?:/.test(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })
    void w.loadURL(`${ORIGIN}/login`)
  })
}

// ── handing the session to ai-lib ──────────────────────────────────────────
// ai-lib (../ai-lib, served from WSL at http://ai.localhost) syncs claude.ai chats too, with claude.ai's session key
// in its settings. It is a web app, so it can't sign in itself: this app hands it the key of its own sign-in, at
// startup and whenever claude.ai sets the cookie (a sign-in, a renewal). A key claude.ai no longer accepts is not
// handed on, so a stale sign-in here never replaces a working key there. ai-lib not running is retried hourly.

// Its service port, not ai.localhost: Windows resolves *.localhost only inside browsers.
const AI_LIB = process.env.AI_LIB_URL ?? 'http://127.0.0.1:4430'
const RETRY_MS = 60 * 60 * 1000

let shared: string | null = null
let sharing: Promise<void> | undefined

async function shareKey(): Promise<void> {
  const key = await cookie('sessionKey')
  if (!key || key === shared) return
  try {
    await claudeWebClient.getJson('/api/organizations')
  } catch {
    return // signed out on claude.ai's side, or claude.ai unreachable: try again later
  }
  try {
    const res = await net.fetch(`${AI_LIB}/api/settings`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ claudeSessionKey: key }),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    shared = key
    console.log('claude.ai session handed to ai-lib')
  } catch (err) {
    console.warn(`ai-lib (${AI_LIB}) didn't take the claude.ai session: ${(err as Error).message}`)
  }
}

const shareKeyOnce = () => (sharing ??= shareKey().finally(() => (sharing = undefined)))

/** Keeps ai-lib's claude.ai session key the same as this app's sign-in. */
export function shareSessionWithAiLib() {
  claudeSession().cookies.on('changed', (_e, c, _cause, removed) => {
    if (!removed && c.name === 'sessionKey' && /claude\.ai$/.test(c.domain ?? '')) void shareKeyOnce()
  })
  void shareKeyOnce()
  setInterval(() => void shareKeyOnce(), RETRY_MS).unref()
}

/** Signs out: drops the partition's cookies and storage. */
export async function disconnectClaude(): Promise<void> {
  await claudeSession().clearStorageData()
}
