import { Hono } from 'hono'
import { validator } from 'hono/validator'
import { isIsoDate } from '../../shared/dates.ts'
import type { GpsCorrection } from '../../shared/types.ts'
import { disconnect, forget, GoogleAuthError, handleCallback, loginUrl, setClient } from '../lib/gdrive/auth.ts'
import { DriveError } from '../lib/gdrive/drive.ts'
import { importNew, importRange, setFolder, status, updateSettings } from '../lib/gps/drive.ts'
import { accountedDays, addOverride, addTrip, deletePlace, deleteTrip, extendTrip, removeSplits, splitAt, getDay, listDays, listPlaces, mergePlace, nextOpenDay, noteTrip, removeOverrides, renamePlace, scanGps, setHomebase, travelDays } from '../lib/gps/scan.ts'
import { bad, defined, notFound, num, obj, optBool, optStr, str } from '../lib/validate.ts'

const dateParam = (date: string) => (isIsoDate(date) ? date : bad('invalid date'))

/** Drive errors become 4xx answers the settings window can show as they are. */
async function drive<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof DriveError || err instanceof GoogleAuthError) bad(err.message)
    throw err
  }
}

/** The page the Google login ends on, in the system browser (Google won't sign in inside the desktop app). */
const callbackPage = (ok: boolean, message: string) => `<!doctype html><meta charset="utf-8"><title>Logtracker</title>
<body style="font:15px system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;color:#333">
<p style="max-width:420px;text-align:center">${ok ? '<b>Google Drive connected.</b><br>' : ''}${message.replace(/[<>&]/g, (c) => `&#${c.charCodeAt(0)};`)}</p>`

export const gpsRoutes = new Hono()
  // Processes new and changed files in data/gps/.
  .post('/gps/scan', async (c) => c.json(await scanGps()))
  // Days with GPS data, with time per kind (for a later heatmap/overview).
  .get('/gps/days', (c) => c.json({ days: listDays() }))
  // Distance and time moving per day in [from, to] (dashboard).
  .get('/gps/travel', (c) => {
    const from = c.req.query('from') ?? ''
    const to = c.req.query('to') ?? ''
    if (!isIsoDate(from) || !isIsoDate(to) || to < from) bad('from and to must be YYYY-MM-DD, from <= to')
    return c.json({ days: travelDays(from, to) })
  })
  // How much of each day in [from, to] is accounted for (the Map's year view).
  .get('/gps/accounted', (c) => {
    const from = c.req.query('from') ?? ''
    const to = c.req.query('to') ?? ''
    if (!isIsoDate(from) || !isIsoDate(to) || to < from) bad('from and to must be YYYY-MM-DD, from <= to')
    return c.json({ days: accountedDays(from, to) })
  })
  // The nearest day after `date` (before it, with back=1) that is not fully accounted for.
  .get('/gps/accounted/next', (c) => c.json({ date: nextOpenDay(dateParam(c.req.query('date') ?? ''), c.req.query('back') === '1') }))
  .get('/gps/places', (c) => c.json({ places: listPlaces() }))
  .post(
    '/gps/places/:id/merge',
    validator('json', (v) => ({ into: str(obj(v), 'into') })),
    (c) => {
      mergePlace(c.req.param('id'), c.req.valid('json').into)
      return c.json({ ok: true })
    },
  )
  .delete('/gps/places/:id', (c) => {
    deletePlace(c.req.param('id'))
    return c.json({ ok: true })
  })
  .get('/gps/day/:date', (c) => c.json(getDay(dateParam(c.req.param('date'))) ?? notFound('GPS day')))
  .patch(
    '/gps/places/:id',
    validator('json', (v) => {
      const name = obj(v).name
      if (name !== null && typeof name !== 'string') bad('name must be a string or null')
      return { name: (name as string | null)?.trim() || null }
    }),
    (c) => {
      renamePlace(c.req.param('id'), c.req.valid('json').name)
      return c.json({ ok: true })
    },
  )
  // Homebase picked by hand (a hotel when travelling); null goes back to the overnight guess.
  .put(
    '/gps/day/:date/homebase',
    validator('json', (v) => {
      const placeId = obj(v).placeId
      if (placeId !== null && typeof placeId !== 'string') bad('placeId must be a string or null')
      return { placeId: placeId as string | null }
    }),
    (c) => {
      const date = dateParam(c.req.param('date'))
      setHomebase(date, c.req.valid('json').placeId)
      return c.json(getDay(date)!)
    },
  )
  // Trips: rows of the timetable grouped by hand, as a time range (epoch ms).
  .post(
    '/gps/day/:date/trips',
    validator('json', (v) => {
      const o = obj(v)
      const start = num(o, 'start')
      const end = num(o, 'end')
      if (!(start < end)) bad('start must be before end')
      return { start, end }
    }),
    (c) => {
      const date = dateParam(c.req.param('date'))
      const { start, end } = c.req.valid('json')
      addTrip(date, start, end)
      return c.json(getDay(date)!)
    },
  )
  .patch(
    '/gps/day/:date/trips/:id',
    // `note`: what it was for. `through`: the day it runs to the end of (a block may take in several days).
    validator('json', (v): { note?: string; through?: string } => {
      const o = obj(v)
      return defined({ note: optStr(o, 'note')?.trim().slice(0, 500), through: o.through === undefined ? undefined : dateParam(str(o, 'through')) })
    }),
    (c) => {
      const date = dateParam(c.req.param('date'))
      const b = c.req.valid('json')
      if (b.note !== undefined) noteTrip(c.req.param('id'), b.note)
      if (b.through !== undefined) extendTrip(c.req.param('id'), b.through)
      return c.json(getDay(date)!)
    },
  )
  // Cuts the row a moment falls in in two (and joins rows cut inside a stretch again).
  .post(
    '/gps/day/:date/split',
    validator('json', (v) => ({ at: num(obj(v), 'at') })),
    (c) => {
      const date = dateParam(c.req.param('date'))
      splitAt(date, c.req.valid('json').at)
      return c.json(getDay(date)!)
    },
  )
  .post(
    '/gps/day/:date/split/remove',
    validator('json', (v) => ({ start: num(obj(v), 'start'), end: num(obj(v), 'end') })),
    (c) => {
      const date = dateParam(c.req.param('date'))
      const b = c.req.valid('json')
      removeSplits(date, b.start, b.end)
      return c.json(getDay(date)!)
    },
  )
  // Corrections: what a stretch of the day really was (a stay at a place, travel, or no data).
  .post(
    '/gps/day/:date/corrections',
    validator('json', (v): { start: number; end: number; kind: GpsCorrection; placeId: string | null } => {
      const o = obj(v)
      const start = num(o, 'start')
      const end = num(o, 'end')
      if (!(start < end)) bad('start must be before end')
      if (o.kind !== 'stay' && o.kind !== 'move' && o.kind !== 'gap') bad('kind is stay, move or gap')
      if (o.placeId != null && typeof o.placeId !== 'string') bad('placeId must be a string or null')
      return { start, end, kind: o.kind, placeId: (o.placeId as string | null | undefined) ?? null }
    }),
    (c) => {
      const date = dateParam(c.req.param('date'))
      addOverride(date, c.req.valid('json'))
      return c.json(getDay(date)!)
    },
  )
  .post(
    '/gps/day/:date/corrections/remove',
    validator('json', (v) => ({ start: num(obj(v), 'start'), end: num(obj(v), 'end') })),
    (c) => {
      const date = dateParam(c.req.param('date'))
      const b = c.req.valid('json')
      removeOverrides(date, b.start, b.end)
      return c.json(getDay(date)!)
    },
  )
  .delete('/gps/day/:date/trips/:id', (c) => {
    const date = dateParam(c.req.param('date'))
    deleteTrip(c.req.param('id'))
    return c.json(getDay(date)!)
  })

  // ── Google Drive import ──
  .get('/gps/drive/status', (c) => c.json(status()))
  .post(
    '/gps/drive/client',
    validator('json', (v) => {
      const o = obj(v)
      const clientId = str(o, 'clientId').trim()
      const clientSecret = str(o, 'clientSecret').trim()
      if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId)) bad('A Google Client ID ends in .apps.googleusercontent.com')
      if (!clientSecret) bad('Paste the client secret too')
      return { clientId, clientSecret }
    }),
    (c) => {
      const { clientId, clientSecret } = c.req.valid('json')
      setClient(clientId, clientSecret)
      return c.json(status())
    },
  )
  .get('/gps/drive/login', (c) => {
    try {
      return c.redirect(loginUrl())
    } catch (err) {
      bad((err as Error).message)
    }
  })
  .get('/gps/drive/callback', async (c) => {
    const q = c.req.query()
    try {
      await handleCallback(q.code, q.state, q.error)
      return c.html(callbackPage(true, 'You can close this tab and go back to Logtracker.'))
    } catch (err) {
      return c.html(callbackPage(false, (err as Error).message), 400)
    }
  })
  .post('/gps/drive/disconnect', (c) => {
    disconnect()
    return c.json(status())
  })
  .post('/gps/drive/forget', (c) => {
    forget()
    return c.json(status())
  })
  .put(
    '/gps/drive/folder',
    validator('json', (v) => ({ folder: str(obj(v), 'folder') })),
    async (c) => {
      await drive(() => setFolder(c.req.valid('json').folder))
      return c.json(status())
    },
  )
  .patch(
    '/gps/drive/settings',
    validator('json', (v) => {
      const o = obj(v)
      const lastDate = o.lastDate
      if (lastDate !== undefined && lastDate !== null && !(typeof lastDate === 'string' && isIsoDate(lastDate))) bad('lastDate must be a YYYY-MM-DD date or null')
      return { auto: optBool(o, 'auto'), lastDate: lastDate as string | null | undefined }
    }),
    (c) => {
      const { auto, lastDate } = c.req.valid('json')
      updateSettings({ ...(auto !== undefined && { auto }), ...(lastDate !== undefined && { lastDate }) })
      return c.json(status())
    },
  )
  // Imports run in the background; the window polls the status for progress and the result.
  .post('/gps/drive/import-new', (c) => {
    importNew().catch(() => {}) // the error is in the status
    return c.json(status())
  })
  .post(
    '/gps/drive/import-range',
    validator('json', (v) => {
      const o = obj(v)
      const from = dateParam(str(o, 'from'))
      const to = dateParam(str(o, 'to'))
      if (from > to) bad('The start date is after the end date')
      return { from, to }
    }),
    (c) => {
      const { from, to } = c.req.valid('json')
      importRange(from, to).catch(() => {})
      return c.json(status())
    },
  )
