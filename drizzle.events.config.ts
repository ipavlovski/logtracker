import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  dialect: 'sqlite',
  schema: './server/db/logs/events-schema.ts',
  out: './server/db/migrations/events',
  dbCredentials: { url: './data/db/events.db' },
})
