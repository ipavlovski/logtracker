import { Hono } from 'hono'
import { validator } from 'hono/validator'
import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { isIsoDate } from '../../shared/dates.ts'
import { addMedia, deleteMedia, MAX_MEDIA, mediaFile } from '../lib/taskMedia.ts'
import { addProgressNote, createTask, deleteProgressNote, deleteTask, listTasks, progressItems, updateTask } from '../lib/tasks.ts'
import { bad, date, defined, obj, optBool, optNum, optStr, str, type Obj } from '../lib/validate.ts'

const MAX_INDENT = 6

function indent(o: Obj): number | undefined {
  const n = optNum(o, 'indent')
  if (n !== undefined && (!Number.isInteger(n) || n < 0 || n > MAX_INDENT)) bad(`indent is 0 to ${MAX_INDENT}`)
  return n
}

function due(o: Obj): string | null | undefined {
  const v = o.due
  if (v === undefined || v === null) return v
  if (typeof v !== 'string' || !isIsoDate(v)) bad('due must be a YYYY-MM-DD date or null')
  return v
}

export const taskRoutes = new Hono()
  .get('/tasks', (c) => c.json({ tasks: listTasks(c.req.query('project')) }))
  .post(
    '/tasks',
    validator('json', (v): { projectId: string; text: string; afterId?: string; indent?: number; due?: string | null } => {
      const o = obj(v)
      return defined({ projectId: str(o, 'projectId'), text: str(o, 'text'), afterId: optStr(o, 'afterId'), indent: indent(o), due: due(o) })
    }),
    (c) => c.json(createTask(c.req.valid('json'))),
  )
  .patch(
    '/tasks/:id',
    validator('json', (v): { text?: string; done?: boolean; indent?: number; due?: string | null; projectId?: string; position?: number } => {
      const o = obj(v)
      return defined({ text: optStr(o, 'text'), done: optBool(o, 'done'), indent: indent(o), due: due(o), projectId: optStr(o, 'projectId'), position: optNum(o, 'position') })
    }),
    (c) => c.json(updateTask(c.req.param('id'), c.req.valid('json'))),
  )
  .delete('/tasks/:id', (c) => {
    deleteTask(c.req.param('id'))
    return c.json({ ok: true })
  })
  // Pictures and videos attached to a task: one file per upload.
  .post(
    '/tasks/:id/media',
    validator('form', (v) => {
      const file = v.file
      if (!(file instanceof File)) bad('file is required')
      if (file.size > MAX_MEDIA) bad(`${file.name} is over ${MAX_MEDIA / 1024 / 1024} MB`)
      return { file }
    }),
    async (c) => {
      const { file } = c.req.valid('form')
      return c.json(addMedia(c.req.param('id'), file.name, file.type, Buffer.from(await file.arrayBuffer())))
    },
  )
  // Served with byte ranges, so videos can seek.
  .get('/tasks/media/:mediaId', (c) => {
    const f = mediaFile(c.req.param('mediaId'))
    const headers: Record<string, string> = { 'content-type': f.mime, 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=31536000, immutable' }
    const range = /^bytes=(\d*)-(\d*)$/.exec(c.req.header('range') ?? '')
    if (range && (range[1] || range[2])) {
      const start = range[1] ? Number(range[1]) : Math.max(0, f.size - Number(range[2]))
      const end = range[1] && range[2] ? Math.min(Number(range[2]), f.size - 1) : f.size - 1
      if (start > end || start >= f.size) return c.body(null, 416, { 'content-range': `bytes */${f.size}` })
      const body = Readable.toWeb(createReadStream(f.path, { start, end })) as ReadableStream
      return c.body(body, 206, { ...headers, 'content-range': `bytes ${start}-${end}/${f.size}`, 'content-length': String(end - start + 1) })
    }
    return c.body(Readable.toWeb(createReadStream(f.path)) as ReadableStream, 200, { ...headers, 'content-length': String(f.size) })
  })
  .delete('/tasks/media/:mediaId', (c) => {
    deleteMedia(c.req.param('mediaId'))
    return c.json({ ok: true })
  })
  // Tasks done and progress notes, per project and day (Progress tab); from/to are optional YYYY-MM-DD.
  .get('/progress', (c) => {
    const from = c.req.query('from')
    const to = c.req.query('to')
    if ((from && !isIsoDate(from)) || (to && !isIsoDate(to))) bad('from and to must be YYYY-MM-DD')
    return c.json({ items: progressItems(from, to) })
  })
  .post(
    '/progress/notes',
    validator('json', (v) => {
      const o = obj(v)
      return { projectId: str(o, 'projectId'), date: date(o, 'date'), text: str(o, 'text').trim() || bad('A note needs text') }
    }),
    (c) => {
      const b = c.req.valid('json')
      return c.json(addProgressNote(b.projectId, b.date, b.text))
    },
  )
  .delete('/progress/notes/:id', (c) => {
    deleteProgressNote(c.req.param('id'))
    return c.json({ ok: true })
  })
