import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  dialect: 'sqlite',
  schema: './server/db/logs/content-schema.ts',
  out: './server/db/migrations/content',
  dbCredentials: { url: './data/db/content.db' },
})
