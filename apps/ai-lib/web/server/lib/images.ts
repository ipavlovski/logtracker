import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { DATA_DIR } from '../db/client.ts'

// Images pasted into prompts, kept as files under data/images/. Chats refer to them by file name. A Claude Code
// image is named by a hash of its bytes, so it is written once however many times it is imported. A claude.ai
// image is named by a hash of its id there, so it is downloaded once.

const DIR = path.join(DATA_DIR, 'images')

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }
const TYPE: Record<string, string> = Object.fromEntries(Object.entries(EXT).map(([t, e]) => [e, t]))

const NAME = /^[0-9a-f]{32}\.(png|jpg|gif|webp)$/

const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex').slice(0, 32)

/** Stores an image under its key (default: its bytes); its file name, or null for a type that is not shown. */
export function saveImage(bytes: Buffer, mediaType: string, key?: string): string | null {
  const ext = EXT[mediaType.split(';')[0]!.trim().toLowerCase()]
  if (!ext || !bytes.length) return null
  const name = `${hash(key ?? bytes)}.${ext}`
  const file = path.join(DIR, name)
  if (!existsSync(file)) {
    mkdirSync(DIR, { recursive: true })
    writeFileSync(file, bytes)
  }
  return name
}

/** The file name of an image saved under this key, if there is one. */
export function storedImage(key: string): string | null {
  const h = hash(key)
  for (const ext of Object.values(EXT)) if (existsSync(path.join(DIR, `${h}.${ext}`))) return `${h}.${ext}`
  return null
}

/** A stored image and its content type; null when the name is not one saveImage makes or the file is gone. */
export function readImage(name: string): { bytes: Buffer; type: string } | null {
  if (!NAME.test(name)) return null
  const file = path.join(DIR, name)
  if (!existsSync(file)) return null
  return { bytes: readFileSync(file), type: TYPE[name.split('.')[1]!]! }
}
