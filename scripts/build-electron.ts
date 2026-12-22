// Bundles the desktop app's main process (with the server), the logs import worker, the jobs worker (server/lib/jobs/)
// and the preload into dist-electron/.
// Usage: tsx scripts/build-electron.ts [--watch] [--channel dev --label 0.2.0.3]
//
// Main and worker are ESM with code splitting, so the server stays in its own chunk that main imports only after it knows the
// data folder. The preload is CommonJS, as sandboxed preloads must be. package.json "dependencies" stay external:
// they are exactly what the main process needs at runtime (the renderer's libraries are devDependencies, since Vite
// bundles them into dist/). Everything else is bundled, the workspace's own packages (packages/*) included.

import { context, type BuildOptions } from 'esbuild'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { fetchFfmpeg } from './fetch-ffmpeg.ts'

const args = process.argv.slice(2)
const watch = args.includes('--watch')
const arg = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const OUT = 'dist-electron'

// The channel (electron/channel.ts): "dev" builds LogtrackerDev.
const define = { __CHANNEL__: JSON.stringify(arg('--channel') ?? 'release'), __BUILD_LABEL__: JSON.stringify(arg('--label') ?? '') }
const { dependencies } = JSON.parse(readFileSync('package.json', 'utf8')) as { dependencies: Record<string, string> }
const external = ['electron', ...Object.keys(dependencies).flatMap((d) => [d, `${d}/*`])]
const common: BuildOptions = { bundle: true, platform: 'node', target: 'node24', external, sourcemap: true, logLevel: 'info', define }
const builds: BuildOptions[] = [
  { ...common, entryPoints: { main: 'electron/main.ts', 'import-worker': 'electron/logs/importWorker.ts', 'jobs-worker': 'server/lib/jobs/worker.ts' }, outdir: OUT, format: 'esm', splitting: true, chunkNames: 'chunks/[name]-[hash]' },
  { ...common, entryPoints: { preload: 'electron/preload.ts' }, outdir: OUT, format: 'cjs', outExtension: { '.js': '.cjs' } },
]

rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })

const contexts = await Promise.all(builds.map((b) => context(b)))
if (watch) await Promise.all(contexts.map((c) => c.watch()))
else {
  // Packaged with the app (electron-builder.yml), for the logs' gif → mp4; a watch build runs unpackaged, with the ffmpeg on PATH.
  await fetchFfmpeg()
  await Promise.all(contexts.map((c) => c.rebuild()))
  await Promise.all(contexts.map((c) => c.dispose()))
}
