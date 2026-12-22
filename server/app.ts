import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { logger } from 'hono/logger'
import { localOnly } from './lib/guard.ts'
import { activityRoutes } from './routes/activity.ts'
import { backupRoutes } from './routes/backups.ts'
import { calendarRoutes } from './routes/calendar.ts'
import { checklistRoutes } from './routes/checklists.ts'
import { commsRoutes } from './routes/comms.ts'
import { digitalRoutes } from './routes/digital.ts'
import { financeRoutes } from './routes/finance.ts'
import { gpsRoutes } from './routes/gps.ts'
import { logsAssets, logsRoutes } from './logs/app.ts'
import { taxonomyRoutes } from './routes/taxonomy.ts'
import { taskRoutes } from './routes/tasks.ts'
import { themeRoutes } from './routes/themes.ts'
import { searchRoutes } from './routes/search.ts'
import { importRoutes } from './routes/imports.ts'
import { recordSteps, undoRoutes } from './routes/undo.ts'

export const app = new Hono()
// Before everything else: only this machine's own programs and pages get in (server/lib/guard.ts).
app.use('*', localOnly)
if (process.env.NODE_ENV !== 'test') app.use('/api/*', logger())

// Each change the window sends is one undo step (server/routes/undo.ts).
app.use('/api/*', recordSteps)

app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status)
  console.error(err)
  return c.json({ error: 'internal error' }, 500)
})

// Only its type is used: the client is typed from it (AppType).
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const routes = app
  .route('/api', activityRoutes)
  .route('/api', gpsRoutes)
  .route('/api', checklistRoutes)
  .route('/api', taxonomyRoutes)
  .route('/api', taskRoutes)
  .route('/api', calendarRoutes)
  .route('/api', financeRoutes)
  .route('/api', commsRoutes)
  .route('/api', digitalRoutes)
  .route('/api', searchRoutes)
  .route('/api', importRoutes)
  .route('/api', backupRoutes)
  .route('/api', themeRoutes)
  .route('/api', undoRoutes)
  .route('/api/logs', logsRoutes)
export type AppType = typeof routes

app.use('/assets/*', logsAssets)
