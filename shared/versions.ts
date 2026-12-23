// Version scheme. main releases are X.Y.Z (package.json "version", tag vX.Y.Z). Dev builds are numbered after the
// release they follow: with main at 0.5.0 they are 0.5.0.1, 0.5.0.2, … (tags v0.5.0.N, `pnpm release:dev`), published
// as GitHub pre-releases, until `pnpm release` rolls them up into the next release (0.6.0, say).
//
// The app's own version must be semver, so 0.5.0.3 is 0.5.1-dev.3 inside the app (a prerelease of the next patch:
// newer than 0.5.0 and every earlier dev build, older than whichever release comes next). LogtrackerDev previews are
// 0.5.1-preview.3, shown as 0.5.0.3-preview.
//
// (Until v0.5.0 dev builds counted towards the next minor: v0.4.0.1 came before v0.4.0. Those tags read by today's
// rule, as builds after their release; nothing depends on their order any more.)

export type Bump = 'major' | 'minor' | 'patch'

export function parseRelease(v: string): [number, number, number] {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v)
  if (!m) throw new Error(`not an X.Y.Z version: ${v}`)
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

export function bump(v: string, kind: Bump): string {
  const [a, b, c] = parseRelease(v)
  return kind === 'major' ? `${a + 1}.0.0` : kind === 'minor' ? `${a}.${b + 1}.0` : `${a}.${b}.${c + 1}`
}

/** What the dev builds made on top of `release` are numbered under: the release itself (0.5.0 → 0.5.0.N). */
export const devSeries = (release: string) => release

/** N of the tags vSERIES.N. */
export function devNumbers(series: string, tags: string[]): number[] {
  const prefix = `v${series}.`
  return tags.flatMap((t) => (t.startsWith(prefix) && /^\d+$/.test(t.slice(prefix.length)) ? [Number(t.slice(prefix.length))] : []))
}

export const nextDevNumber = (series: string, tags: string[]) => Math.max(0, ...devNumbers(series, tags)) + 1

/** Dev build N of a series, as semver: a prerelease of the patch after the release it follows. */
export const devSemver = (series: string, n: number) => `${bump(series, 'patch')}-dev.${n}`

/** A LogtrackerDev preview of dev build N, as semver. */
export const previewSemver = (series: string, n: number) => `${bump(series, 'patch')}-preview.${n}`

/** The app version a release tag stands for: v0.5.0 → 0.5.0, v0.5.0.3 → 0.5.1-dev.3; null for other tags. */
export function tagVersion(tag: string): string | null {
  const m = /^v(\d+\.\d+\.\d+)(?:\.(\d+))?$/.exec(tag)
  return m ? (m[2] ? devSemver(m[1]!, Number(m[2])) : m[1]!) : null
}

/** How a version is shown: 0.5.1-dev.3 → 0.5.0.3, 0.5.1-preview.3 → 0.5.0.3-preview (the release it follows, then N). */
export function versionLabel(v: string): string {
  const m = /^(\d+)\.(\d+)\.(\d+)-(dev|preview)\.(\d+)(.*)$/.exec(v)
  // Patch 0 can't follow a release: shown as it is.
  if (!m || m[3] === '0') return v
  return `${m[1]}.${m[2]}.${Number(m[3]) - 1}.${m[5]}${m[4] === 'preview' ? '-preview' : ''}${m[6]}`
}

/** Orders X.Y.Z and X.Y.Z-dev.N versions (X.Y.Z-dev.N before X.Y.Z, as semver has it); <0, 0 or >0. */
export function compareVersions(a: string, b: string): number {
  const key = (v: string) => {
    const m = /^(\d+)\.(\d+)\.(\d+)(?:-[a-z]+\.(\d+))?/.exec(v)
    if (!m) return [0, 0, 0, 0]
    return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? Infinity : Number(m[4])]
  }
  const [x, y] = [key(a), key(b)]
  for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i]! < y[i]! ? -1 : 1
  return 0
}

/** Release tags (vX.Y.Z and dev builds' vX.Y.Z.N), oldest first. */
export const sortTags = (tags: string[]) =>
  tags.filter((t) => tagVersion(t)).sort((x, y) => compareVersions(tagVersion(x)!, tagVersion(y)!))

/** Dev builds' tags (vX.Y.Z.N), oldest first. */
export const sortDevTags = (tags: string[]) => sortTags(tags).filter((t) => tagVersion(t)!.includes('-'))
