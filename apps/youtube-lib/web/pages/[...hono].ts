import type { APIRoute } from 'astro'
import app from '../server/app.ts'

// Everything the pages don't match (/api) goes to the Hono app.
export const ALL: APIRoute = ({ request }) => app.fetch(request)
