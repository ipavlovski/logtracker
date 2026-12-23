// Builds the working tree as LogtrackerDev (electron/channel.ts) and (re)starts it on Windows, next to the
// released Logtracker. Usage: pnpm preview  (from WSL, or from a Windows shell)
//
// Version: previews are labelled with the dev build they lead up to (shared/versions.ts): with main at 0.5.0 and
// v0.5.0.2 the last dev build, 0.5.0.3-preview. Nothing is tagged; `pnpm release:dev` does that.

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { git, out, run, uncommitted } from './lib/run.ts'
import { devSeries, nextDevNumber, previewSemver } from '../shared/versions.ts'

const EXE = 'LogtrackerDev.exe'
const WSL = process.platform === 'linux' && !!out('sh', ['-c', 'command -v wslpath'], { ok: true })
if (process.platform !== 'win32' && !WSL) throw new Error('pnpm preview runs on Windows or in WSL')
// Windows programs run from a WSL folder print a UNC warning: start them from C:.
const winOpts = WSL ? { cwd: '/mnt/c' } : {}

const t0 = Date.now()
const step = (msg: string) => console.log(`\n▸ ${msg}  (${((Date.now() - t0) / 1000).toFixed(0)} s)`)

// ── version ─────────────────────────────────────────────────────────────────

const release = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version
const series = devSeries(release)
// A repository without commits yet has no HEAD.
const branch = out('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { ok: true }) || out('git', ['branch', '--show-current'], { ok: true })
const dirty = uncommitted()
const n = nextDevNumber(series, git('tag', '-l').split('\n'))
const label = `${series}.${n}-preview`
console.log(`LogtrackerDev ${label}  (main ${release}, ${branch} @ ${out('git', ['rev-parse', '--short', 'HEAD'], { ok: true }) || 'no commits'}${dirty.length ? ` + ${dirty.length} uncommitted change(s)` : ''})`)

// ── build ───────────────────────────────────────────────────────────────────

step('type check')
run('tsc', ['--noEmit'])
step('renderer')
run('vite', ['build', '--logLevel', 'warn'])
step('main process')
run('tsx', ['scripts/build-electron.ts', '--channel', 'dev', '--label', label])
step('package')
run('pnpm', [
  'exec',
  'electron-builder',
  '--win',
  '--dir',
  '--config',
  'electron-builder.dev.yml',
  `-c.extraMetadata.version=${previewSemver(series, n)}`,
  `-c.buildVersion=${series}.${n}`,
])
const built = path.resolve('release-dev/win-unpacked')

// ── deploy ──────────────────────────────────────────────────────────────────

const localAppData = WSL ? out('wslpath', ['-u', out('cmd.exe', ['/d', '/c', 'echo %LOCALAPPDATA%'], winOpts)]) : process.env.LOCALAPPDATA!
const target = path.join(localAppData, 'Programs', 'LogtrackerDev')
const targetWin = WSL ? out('wslpath', ['-w', target]) : target

const running = () => out('tasklist.exe', ['/FI', `IMAGENAME eq ${EXE}`, '/NH'], winOpts).includes(EXE)
const wasRunning = running()
if (wasRunning) {
  // Without /F, taskkill asks the app to close (it lives in the tray, so it quits rather than hides): the activity
  // recorder and the journal mirror are flushed and the databases closed.
  step('closing the running LogtrackerDev')
  out('taskkill.exe', ['/IM', EXE], { ...winOpts, ok: true })
  const deadline = Date.now() + 20_000
  while (running() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 500))
  if (running()) {
    console.log('Still running after 20 s: forcing it.')
    out('taskkill.exe', ['/F', '/T', '/IM', EXE], { ...winOpts, ok: true })
    await new Promise((r) => setTimeout(r, 1000))
  }
}

step(`copying to ${targetWin}`)
if (WSL) {
  // Electron's own files only change with its version (and their size with it); the app's are always copied. So is
  // the exe: electron-builder writes the icon, version and asar hash into it, which seldom changes its size.
  run('rsync', ['-r', '--size-only', '--delete', '--exclude', '/resources/', '--exclude', `/${EXE}`, `${built}/`, `${target}/`])
  run('rsync', ['-r', '--delete', `${built}/resources/`, `${target}/resources/`])
  run('rsync', [`${built}/${EXE}`, `${target}/${EXE}`])
} else {
  const r = out('robocopy', [built, target, '/MIR', '/NFL', '/NDL', '/NJH', '/NJS', '/NP'], { ok: true })
  if (r.includes('ERROR')) throw new Error(r)
}

// The capture extension (extension/), where Chrome on Windows can load it unpacked (a WSL path doesn't load
// reliably). After a change, its reload button on chrome://extensions picks it up.
const extension = path.join(localAppData, 'LogtrackerChromeExtension')
step(`copying the Chrome extension to ${WSL ? `${out('wslpath', ['-w', localAppData])}\\LogtrackerChromeExtension` : extension}`)
if (WSL) run('rsync', ['-r', '--delete', 'extension/', `${extension}/`])
else {
  const r = out('robocopy', ['extension', extension, '/MIR', '/NFL', '/NDL', '/NJH', '/NJS', '/NP'], { ok: true })
  if (r.includes('ERROR')) throw new Error(r)
}

step(wasRunning ? 'restarting' : 'starting')
// Start menu shortcut, for reopening it without a rebuild (written every time, in case it was removed).
const shortcutScript = (dir: string) => `$s = (New-Object -ComObject WScript.Shell).CreateShortcut("$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs\\LogtrackerDev.lnk")
$s.TargetPath = '${dir}\\${EXE}'; $s.WorkingDirectory = '${dir}'; $s.Description = 'Logtracker dev build (pnpm preview)'; $s.Save()`
run('powershell.exe', ['-NoProfile', '-Command', `${shortcutScript(targetWin)}; Start-Process -FilePath '${targetWin}\\${EXE}'`], winOpts)

step(`LogtrackerDev ${label} is running`)
