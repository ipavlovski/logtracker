import { isChatSource, type ChatSource } from '../../shared/types.ts'
import { createStore } from './store.ts'

// Where the page is, kept in the URL so links (the MCP tools hand them out) and Back work:
//   /?chat=<id>&turn=<n>   a transcript, scrolled to prompt n
//   /?source=<s>&q=<text>  the list, filtered

export interface Nav {
  chatId: string | null
  /** Index of the prompt to reveal; cleared once the transcript has scrolled to it. */
  turn: number | null
  source: ChatSource | null
  q: string
}

function read(): Nav {
  const p = new URLSearchParams(location.search)
  const turn = Number(p.get('turn'))
  const source = p.get('source')
  return {
    chatId: p.get('chat') || null,
    turn: p.has('turn') && Number.isInteger(turn) && turn >= 0 ? turn : null,
    source: isChatSource(source) ? source : null,
    q: p.get('q') ?? '',
  }
}

function href(n: Nav): string {
  const p = new URLSearchParams()
  if (n.chatId) {
    p.set('chat', n.chatId)
    if (n.turn !== null) p.set('turn', String(n.turn))
  } else {
    if (n.source) p.set('source', n.source)
    if (n.q) p.set('q', n.q)
  }
  const qs = p.toString()
  return qs ? `/?${qs}` : '/'
}

export const navStore = createStore<Nav>(typeof location === 'undefined' ? { chatId: null, turn: null, source: null, q: '' } : read())

if (typeof window !== 'undefined') window.addEventListener('popstate', () => navStore.set(() => read()))

/** Goes to `patch`: a new history entry when the chat changes, otherwise the current one is replaced. */
function go(patch: Partial<Nav>) {
  const prev = navStore.get()
  const next = { ...prev, ...patch }
  navStore.set(() => next)
  const url = href(next)
  if (url === location.pathname + location.search) return
  if (next.chatId !== prev.chatId) history.pushState(null, '', url)
  else history.replaceState(null, '', url)
}

/** Shows a chat's transcript (null = the list), scrolled to prompt `turn` when given. */
export function openChat(chatId: string | null, opts: { turn?: number } = {}) {
  // Back from a transcript the list was opened from keeps the list's scroll position.
  if (!chatId && navStore.get().chatId && history.state?.fromList) return history.back()
  go({ chatId, turn: opts.turn ?? null })
  if (chatId) history.replaceState({ fromList: true }, '', location.href)
}

export function clearChatTurn() {
  if (navStore.get().turn !== null) go({ turn: null })
}

export const setChatSource = (source: ChatSource | null) => go({ source })
export const setQuery = (q: string) => go({ q })
