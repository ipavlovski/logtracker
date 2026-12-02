import { Hono } from 'hono'
import { validator } from 'hono/validator'
import { PROJECT_KINDS, type ProjectKind } from '../../shared/types.ts'
import { activityProjectsBetween, assignProject, createProject, deleteProject, listProjects, setActivityProject, updateProject } from '../lib/projects.ts'
import { bad, defined, num, obj, optBool, optId, optNum, optStr, str, type Obj } from '../lib/validate.ts'

const DAY_MS = 86_400_000
const MAX_IDS = 10_000

const title = (o: Obj) => str(o, 'title').trim() || bad('A project needs a title')
const target = (o: Obj): string | null => (o.projectId === undefined ? bad('projectId is required (null untags)') : optId(o, 'projectId')!)

function ids(o: Obj): (string | number)[] {
  const v = o.ids
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' && typeof x !== 'number')) bad('ids must be an array of ids')
  if (v.length > MAX_IDS) bad('too many ids')
  return v as (string | number)[]
}

function range(from: number, to: number, maxDays: number) {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) bad('from and to must be epoch ms, from < to')
  if (to - from > maxDays * DAY_MS) bad('range too long')
}

export const projectRoutes = new Hono()
  .get('/projects', (c) => c.json({ projects: listProjects() }))
  .post(
    '/projects',
    validator('json', (v) => {
      const o = obj(v)
      return { title: title(o), color: optStr(o, 'color') ?? null }
    }),
    (c) => {
      const b = c.req.valid('json')
      return c.json(createProject(b.title, b.color))
    },
  )
  // Tags items of one kind with a project, or untags them with projectId: null.
  .put(
    '/projects/assign',
    validator('json', (v) => {
      const o = obj(v)
      if (!PROJECT_KINDS.includes(o.kind as ProjectKind)) bad(`kind is one of ${PROJECT_KINDS.join(', ')}`)
      return { kind: o.kind as ProjectKind, ids: ids(o), projectId: target(o) }
    }),
    (c) => {
      const b = c.req.valid('json')
      return c.json({ changed: assignProject(b.kind, b.ids, b.projectId) })
    },
  )
  .patch(
    '/projects/:id',
    validator('json', (v): { title?: string; color?: string; archived?: boolean; position?: number } => {
      const o = obj(v)
      return defined({ title: o.title === undefined ? undefined : title(o), color: optStr(o, 'color'), archived: optBool(o, 'archived'), position: optNum(o, 'position') })
    }),
    (c) => c.json(updateProject(c.req.param('id'), c.req.valid('json'))),
  )
  .delete('/projects/:id', (c) => {
    deleteProject(c.req.param('id'))
    return c.json({ ok: true })
  })
  // Computer activity per 5-minute slot: the slots tagged in [from, to) (epoch ms)…
  .get('/activity/projects', (c) => {
    const from = Number(c.req.query('from'))
    const to = Number(c.req.query('to'))
    range(from, to, 400)
    return c.json({ slots: activityProjectsBetween(from, to) })
  })
  // …and tagging every slot [from, to) touches (null untags them).
  .put(
    '/activity/projects',
    validator('json', (v) => {
      const o = obj(v)
      const b = { from: num(o, 'from'), to: num(o, 'to'), projectId: target(o) }
      range(b.from, b.to, 2)
      return b
    }),
    (c) => {
      const b = c.req.valid('json')
      return c.json({ slots: setActivityProject(b.from, b.to, b.projectId) })
    },
  )
