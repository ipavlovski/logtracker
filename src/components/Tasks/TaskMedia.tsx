import { useEffect, useState } from 'react'
import type { TaskMediaDTO } from '../../../shared/types.ts'
import { api, unwrap } from '../../api.ts'
import { Modal } from '../Modal/Modal.tsx'
import styles from './Tasks.module.css'

// Pictures and videos on tasks: what a paste carries, uploading it, thumbnails under a task and a full-size viewer.

const MEDIA_EXT = /\.(png|jpe?g|gif|webp|bmp|svg|avif|mp4|webm|mov|mkv|ogv)$/i
const isMedia = (f: File) => f.type.startsWith('image/') || f.type.startsWith('video/') || (!f.type && MEDIA_EXT.test(f.name))

/** What a paste carries: its pictures and videos, its text, and the names of files that are neither. */
export function readClipboard(data: DataTransfer | null): { files: File[]; text: string; refused: string[] } {
  const all = [...(data?.files ?? [])]
  return { files: all.filter(isMedia), text: data?.getData('text/plain') ?? '', refused: all.filter((f) => !isMedia(f)).map((f) => f.name) }
}

/** Uploads the files to a task, one at a time. */
export async function uploadMedia(taskId: string, files: File[]) {
  for (const file of files) await unwrap(api.tasks[':id'].media.$post({ param: { id: taskId }, form: { file } }))
}

export const mediaUrl = (m: TaskMediaDTO) => `/api/tasks/media/${m.id}`

/** A picture or a video's first frame, fitted in a small box. */
function Thumb({ src, video, name }: { src: string; video: boolean; name: string }) {
  return video ? (
    <>
      <video src={src} preload="metadata" muted playsInline />
      <span className={styles.play} aria-hidden>
        ▶
      </span>
    </>
  ) : (
    <img src={src} alt={name} loading="lazy" draggable={false} />
  )
}

/** A task's media as thumbnails; a click opens one full size, × removes it. */
export function MediaStrip({ media, onRemove }: { media: TaskMediaDTO[]; onRemove: (m: TaskMediaDTO) => void }) {
  const [open, setOpen] = useState<TaskMediaDTO | null>(null)
  if (!media.length) return null
  return (
    <div className={styles.media}>
      {media.map((m) => (
        <figure key={m.id} className={styles.thumb}>
          <button className={styles.thumbOpen} onClick={() => setOpen(m)} title={m.name}>
            <Thumb src={mediaUrl(m)} video={m.mime.startsWith('video/')} name={m.name} />
          </button>
          <button className={styles.thumbRemove} onClick={() => onRemove(m)} aria-label={`Remove ${m.name}`} title="Remove">
            ×
          </button>
        </figure>
      ))}
      {open && <Viewer src={mediaUrl(open)} video={open.mime.startsWith('video/')} name={open.name} onClose={() => setOpen(null)} />}
    </div>
  )
}

/** Files about to be attached (in the new-task composer), shown from memory until uploaded. */
export function PendingStrip({ files, onRemove }: { files: File[]; onRemove: (f: File) => void }) {
  const [urls, setUrls] = useState<Map<File, string>>(new Map())
  useEffect(() => {
    const next = new Map(files.map((f) => [f, URL.createObjectURL(f)]))
    setUrls(next)
    return () => next.forEach((u) => URL.revokeObjectURL(u))
  }, [files])
  if (!files.length) return null
  return (
    <div className={styles.media}>
      {files.map((f) => {
        const src = urls.get(f)
        return (
          <figure key={src ?? f.name} className={styles.thumb}>
            <div className={styles.thumbOpen}>{src && <Thumb src={src} video={f.type.startsWith('video/') || /\.(mp4|webm|mov|mkv|ogv)$/i.test(f.name)} name={f.name} />}</div>
            <button className={styles.thumbRemove} onClick={() => onRemove(f)} aria-label={`Remove ${f.name}`} title="Remove">
              ×
            </button>
          </figure>
        )
      })}
    </div>
  )
}

function Viewer({ src, video, name, onClose }: { src: string; video: boolean; name: string; onClose: () => void }) {
  return (
    <Modal title={name} onClose={onClose} large className={styles.viewer}>
      <div className={styles.viewerBody} onClick={(e) => e.target === e.currentTarget && onClose()}>
        {video ? <video src={src} controls autoPlay /> : <img src={src} alt={name} />}
      </div>
    </Modal>
  )
}
