import type { ClipboardEvent } from 'react'

// Pasting and dropping images, gifs and videos into a video's notes and comments.

export const mediaFiles = (list: FileList | null | undefined) => [...(list ?? [])].filter((f) => /^(image|video)\//.test(f.type))

/** Hands pasted media to `onFiles`; any other paste goes on as usual. */
export function pasteMedia(e: ClipboardEvent, onFiles: (files: File[]) => void) {
  const files = mediaFiles(e.clipboardData.files)
  if (!files.length) return
  e.preventDefault()
  onFiles(files)
}
