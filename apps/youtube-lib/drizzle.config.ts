import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  dialect: 'sqlite',
  schema: './web/server/db/schema.ts',
  out: './web/server/db/migrations',
  dbCredentials: { url: './data/app.db' },
})
