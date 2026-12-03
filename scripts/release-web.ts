/**
 * Releases the web apps (apps/ai-lib, apps/youtube-lib) to their local install:
 *
 *   pnpm release:web [ai-lib|youtube-lib …]   (default: both)
 *
 * Tests this checkout's web apps and packages, fast-forwards the install (~/apps/logtracker, a worktree on the local
 * `deploy` branch) to this branch, installs and builds the apps there, backs up their databases and restarts their
 * systemd user services. `main` is the desktop app's release branch (scripts/release.ts), so the install has a
 * branch of its own; `deploy` only ever fast-forwards to `dev`.
 *
 * Each app's data/ in the install (the real chats and videos) is git-ignored, so there is nothing to commit; it's
 * backed up to data/backups/ instead, because the restarted server applies any new migrations on startup.
 * One-time setup (worktree, data, services, Caddy, startup): ops/setup-web.sh (`pnpm setup:web`).
 */
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'

const LOCAL = process.env.LOGTRACKER_WEB_INSTALL_DIR ?? path.join(os.homedir(), 'apps/logtracker')
const BRANCH = 'deploy'
const KEEP_BACKUPS = 10

const APPS = {
  'ai-lib': { service: 'ai-lib', port: 4430, url: 'http://ai.localhost' },
  'youtube-lib': { service: 'youtube-lib', port: 4440, url: 'http://yt.localhost' },
} as const
type App = keyof typeof APPS

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim()
const gitOk = (cwd: string, ...args: string[]) => spawnSync('git', ['-C', cwd, ...args], { stdio: 'inherit' }).status === 0

function run(cwd: string, cmd: string, args: string[]) {
  console.log(`\n$ ${cmd} ${args.join(' ')}   (${cwd})`)
  if (spawnSync(cmd, args, { cwd, stdio: 'inherit' }).status !== 0) fail(`${cmd} ${args.join(' ')} failed`)
}

function fail(message: string): never {
  console.error(`\n✗ ${message}`)
  process.exit(1)
}

async function waitForServer(app: App) {
  const { port, service } = APPS[app]
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/api/settings`)).ok) return
    } catch {}
    await new Promise((r) => setTimeout(r, 1000))
  }
  fail(`the ${service} service didn't answer on :${port}; see journalctl --user -u ${service}`)
}

/** data/backups/app-<date>-<time>-<sha>.db, the sha being the version that wrote it; keeps the newest few. */
async function backup(app: App, sha: string) {
  const data = path.join(LOCAL, 'apps', app, 'data')
  const db = path.join(data, 'app.db')
  if (!fs.existsSync(db)) return
  const dir = path.join(data, 'backups')
  fs.mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')
  const dest = path.join(dir, `app-${stamp}-${sha}.db`)
  const src = new Database(db, { readonly: true, fileMustExist: true })
  try {
    await src.backup(dest)
  } finally {
    src.close()
  }
  console.log(`\nBacked up ${app}'s database to ${path.relative(LOCAL, dest)}`)
  const old = fs.readdirSync(dir).filter((f) => /^app-.*\.db$/.test(f)).sort().slice(0, -KEEP_BACKUPS)
  for (const f of old) fs.rmSync(path.join(dir, f))
}

const wanted = process.argv.slice(2).filter((a) => !a.startsWith('-'))
for (const a of wanted) if (!(a in APPS)) fail(`unknown app ${a}: one of ${Object.keys(APPS).join(', ')}`)
const apps = (wanted.length ? wanted : Object.keys(APPS)) as App[]

if (!fs.existsSync(LOCAL)) fail(`no install at ${LOCAL}; run \`pnpm setup:web\` first`)
const here = git(process.cwd(), 'rev-parse', '--show-toplevel')
if (path.resolve(here) === path.resolve(LOCAL)) fail('run this from the dev checkout, not the install')
const branch = git(here, 'rev-parse', '--abbrev-ref', 'HEAD')
if (branch !== 'dev') fail(`this checkout is on ${branch}; release from dev`)
if (git(LOCAL, 'rev-parse', '--abbrev-ref', 'HEAD') !== BRANCH) fail(`${LOCAL} isn't on ${BRANCH}`)

// The install only ever changes through releases.
const dirty = git(LOCAL, 'status', '--porcelain', '--untracked-files=no')
if (dirty) fail(`${LOCAL} has local changes; commit them on ${branch} instead, or discard them:\n${dirty}`)

if (git(here, 'status', '--porcelain')) console.warn('! Uncommitted changes in this checkout are not part of the release')
const filters = [...apps.map((a) => `./apps/${a}`), './packages/*'].flatMap((f) => ['--filter', f])
run(here, 'pnpm', ['-r', ...filters, 'test'])
run(here, 'pnpm', ['-r', ...filters, 'typecheck'])

const before = git(LOCAL, 'rev-parse', '--short', 'HEAD')
console.log(`\nFast-forwarding ${BRANCH} to ${branch}`)
if (!gitOk(LOCAL, 'merge', '--ff-only', '-q', branch)) fail(`${BRANCH} has commits ${branch} lacks; ${BRANCH} only ever follows ${branch}`)

// Only the web apps and what they use: the desktop app's dependencies (Electron…) aren't needed here.
run(LOCAL, 'pnpm', ['install', '--frozen-lockfile', ...apps.flatMap((a) => ['--filter', `./apps/${a}...`])])
for (const app of apps) run(path.join(LOCAL, 'apps', app), 'pnpm', ['build'])
for (const app of apps) await backup(app, before)
for (const app of apps) {
  run(LOCAL, 'systemctl', ['--user', 'restart', APPS[app].service])
  await waitForServer(app)
}

console.log(`\n✓ ${BRANCH} @ ${git(LOCAL, 'rev-parse', '--short', 'HEAD')} is running: ${apps.map((a) => APPS[a].url).join(', ')}`)
