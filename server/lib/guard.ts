import type { MiddlewareHandler } from 'hono'
import { HTTPException } from 'hono/http-exception'

// The server listens on 127.0.0.1 only, but any web page open in a browser on this machine can still send requests
// there. Two checks keep them out:
//
// - Host: the request must be addressed to 127.0.0.1 or localhost. A page that points its own domain at 127.0.0.1
//   (DNS rebinding) to read the answers arrives with that domain as the host.
// - Origin: browsers add it to every cross-origin request that can change something (any POST/PUT/PATCH/DELETE,
//   form posts and uploads included). It must be the app's own page, the dev page (Vite), or a browser extension
//   (the capture extension). Requests without one come from programs, not pages: the MCP server, curl, the tests.

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

let devOrigins = true
/** Vite's dev page (another port on this machine) may call the API; turned off when the server serves the built app. */
export function allowDevOrigins(allow: boolean) {
  devOrigins = allow
}

function originAllowed(origin: string, port: string): boolean {
  if (/^(chrome|moz)-extension:\/\//.test(origin)) return true
  let u: URL
  try {
    u = new URL(origin)
  } catch {
    return false // "null" (sandboxed pages, files) included
  }
  if (!LOCAL_HOSTS.has(u.hostname)) return false
  return devOrigins || (u.port || '80') === port
}

export const localOnly: MiddlewareHandler = async (c, next) => {
  const url = new URL(c.req.url)
  if (!LOCAL_HOSTS.has(url.hostname)) throw new HTTPException(403, { message: 'this server only answers on 127.0.0.1' })
  const origin = c.req.header('origin')
  if (origin && !originAllowed(origin, url.port || '80')) throw new HTTPException(403, { message: 'requests from other sites are not allowed' })
  await next()
}
