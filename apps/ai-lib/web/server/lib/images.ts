import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { DATA_DIR } from '../db/client.ts'

// Images pasted into prompts, kept as files under data/images/ and named by a hash of their bytes, so an image is
// written once however many times it is imported. Chats refer to them by file name.

const DIR = path.join(DATA_DIR, 'images')

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }
const TYPE: Record<string, string> = Object.fromEntries(Object.entries(EXT).map(([t, e]) => [e, t]))

const NAME = /^[0-9a-f]{32}\.(png|jpg|gif|webp)$/

/** Stores a base64 image; its file name, or null for a type that is not shown. */
export function saveImage(base64: string, mediaType: string): string | null {
  const ext = EXT[mediaType]
  if (!ext || !base64) return null
  const bytes = Buffer.from(base64, 'base64')
  const name = `${createHash('sha256').update(bytes).digest('hex').slice(0, 32)}.${ext}`
  const file = path.join(DIR, name)
  if (!existsSync(file)) {
    mkdirSync(DIR, { recursive: true })
    writeFileSync(file, bytes)
  }
  return name
}

/** A stored image and its content type; null when the name is not one saveImage makes or the file is gone. */
export function readImage(name: string): { bytes: Buffer; type: string } | null {
  if (!NAME.test(name)) return null
  const file = path.join(DIR, name)
  if (!existsSync(file)) return null
  return { bytes: readFileSync(file), type: TYPE[name.split('.')[1]!]! }
}
