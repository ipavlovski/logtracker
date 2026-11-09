/**
 * Release the current branch (normally `dev`) to the local install:
 *
 *   pnpm release    test this checkout, merge it into `main` in ~/apps/youtube-lib, build there, back up the
 *                   database and restart the `youtube-lib` systemd user service behind http://youtube.localhost.
 *
 * The install's data/ (the real catalog) is git-ignored, so there is nothing to commit; it's backed up
 * to data/backups/ instead, because the restarted server applies any new migrations on startup.
 * One-time setup (worktree, data copy, service, Caddy, startup): ops/setup-local.sh.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { backupDb } from './db-backup.ts'

const LOCAL = process.env.YTLIB_INSTALL_DIR ?? path.join(os.homedir(), 'apps/youtube-lib')
const SERVICE = 'youtube-lib'
const PORT = 4440
const KEEP_BACKUPS = 10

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

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/api/settings`)).ok) return
    } catch {}
    await new Promise((r) => setTimeout(r, 1000))
  }
  fail(`the ${SERVICE} service didn't answer on :${PORT}; see journalctl --user -u ${SERVICE}`)
}

/** data/backups/app-<date>-<time>-<sha>.db, the sha being the version that wrote it; keeps the newest few */
async function backup(sha: string) {
  const db = path.join(LOCAL, 'data/app.db')
  if (!fs.existsSync(db)) return
  const dir = path.join(LOCAL, 'data/backups')
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')
  const dest = path.join(dir, `app-${stamp}-${sha}.db`)
  await backupDb(db, dest)
  console.log(`\nBacked up the database to ${path.relative(LOCAL, dest)}`)
  const old = fs.readdirSync(dir).filter((f) => /^app-.*\.db$/.test(f)).sort().slice(0, -KEEP_BACKUPS)
  for (const f of old) fs.rmSync(path.join(dir, f))
}

if (!fs.existsSync(LOCAL)) fail(`no local install at ${LOCAL}; run \`pnpm setup:local\` first`)
const here = git(process.cwd(), 'rev-parse', '--show-toplevel')
if (path.resolve(here) === path.resolve(LOCAL)) fail('run this from the dev checkout, not the install')
const branch = git(here, 'rev-parse', '--abbrev-ref', 'HEAD')
if (branch === 'main') fail('this checkout is on main; release from dev (or a feature branch)')

// the install only ever changes through releases
const dirty = git(LOCAL, 'status', '--porcelain', '--untracked-files=no')
if (dirty) fail(`${LOCAL} has local changes; commit them on ${branch} instead, or discard them:\n${dirty}`)

if (git(here, 'status', '--porcelain')) console.warn('! Uncommitted changes in this checkout are not part of the release')
run(here, 'pnpm', ['test'])
run(here, 'pnpm', ['typecheck'])

const before = git(LOCAL, 'rev-parse', '--short', 'HEAD')
console.log(`\nMerging ${branch} into main`)
if (!gitOk(LOCAL, 'merge', '--ff-only', '-q', branch) && !gitOk(LOCAL, 'merge', '--no-edit', branch)) {
  gitOk(LOCAL, 'merge', '--abort')
  fail(`${branch} conflicts with main; run \`git merge main\` here, resolve, commit and release again`)
}

run(LOCAL, 'pnpm', ['install', '--frozen-lockfile'])
run(LOCAL, 'pnpm', ['build'])
await backup(before)
run(LOCAL, 'systemctl', ['--user', 'restart', SERVICE])
await waitForServer()

// pick up a merge commit made above, so the next release fast-forwards
if (!gitOk(here, 'merge', '--ff-only', '-q', 'main')) console.warn(`! Couldn't fast-forward ${branch} to main; merge it yourself`)
console.log(`\n✓ main @ ${git(LOCAL, 'rev-parse', '--short', 'HEAD')} is running at http://youtube.localhost`)
