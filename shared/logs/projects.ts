// Projects are paths, as tags are: "tidewater/quote-request" is the quote-request part of the tidewater project.
// Unlike tags they keep their case and spaces as typed.

export const PROJECT_SEP = '/'

/** A project's path as it is kept: each level on one line with single spaces, empty levels dropped; '' for none. */
export function cleanProject(raw: string | null | undefined): string {
  return (raw ?? '')
    .split(PROJECT_SEP)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(PROJECT_SEP)
}

/** The path's levels, each with the path down to it: tidewater/quote → [tidewater, tidewater], [quote, tidewater/quote]. */
export function projectLevels(path: string): { name: string; path: string }[] {
  const parts = path.split(PROJECT_SEP)
  return parts.map((name, i) => ({ name, path: parts.slice(0, i + 1).join(PROJECT_SEP) }))
}

const lower = (s: string) => s.toLowerCase()

/** `path` is the project `root` or one of its sub-projects (in any case). */
export const isUnderProject = (path: string, root: string) => lower(path) === lower(root) || lower(path).startsWith(lower(root) + PROJECT_SEP)

/** Where `path` (`from` or under it) is once `from` has moved to `to`. */
export const moveProjectPath = (path: string, from: string, to: string) => to + path.slice(from.length)

/** `name` with the levels some known project has already spelled as they are there; the rest as given. */
export function spellProject(name: string, known: string[]): string {
  for (const { path } of projectLevels(name).reverse()) {
    const has = known.find((k) => isUnderProject(k, path))
    if (has) return has.slice(0, path.length) + name.slice(path.length)
  }
  return name
}

/** The sub-projects at every depth under `root`, each with its path from there: tidewater/quote/roof → quote/roof. */
export const subProjects = <P extends { name: string }>(projects: P[], root: string): (P & { label: string })[] =>
  projects.filter((p) => lower(p.name) !== lower(root) && isUnderProject(p.name, root)).map((p) => ({ ...p, label: p.name.slice(root.length + 1) }))

/** The sub-projects under `root` a row per depth, the shallowest first, each with how many it has directly under it. */
export function subProjectRows<P extends { name: string }>(projects: P[], root: string): (P & { label: string; nested: number })[][] {
  const subs = subProjects(projects, root)
  const depth = (path: string) => path.split(PROJECT_SEP).length
  const rows = new Map<number, (P & { label: string; nested: number })[]>()
  for (const p of subs) {
    const at = depth(p.name)
    const nested = subs.filter((q) => depth(q.name) === at + 1 && isUnderProject(q.name, p.name)).length
    rows.set(at, [...(rows.get(at) ?? []), { ...p, nested }])
  }
  return [...rows].sort(([a], [b]) => a - b).map(([, row]) => row)
}

/**
 * Every project there is: the ones entries carry and the levels above them (tidewater, when only tidewater/quote has
 * entries), each with the entries of its whole subtree, by name.
 */
export function projectTree<P extends { name: string; active: number; archived: number }>(infos: P[]): { name: string; active: number; archived: number }[] {
  const byKey = new Map<string, { name: string; active: number; archived: number }>()
  for (const info of infos)
    for (const level of projectLevels(info.name)) {
      const at = byKey.get(lower(level.path)) ?? { name: level.path, active: 0, archived: 0 }
      at.active += info.active
      at.archived += info.archived
      byKey.set(lower(level.path), at)
    }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }))
}
