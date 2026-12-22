import { parseAiUpload } from '../ai/upload.ts'
import { parseCommsFile, parseCommsPath } from '../comms/parsers.ts'
import { readNewVisits } from '../digital/chromeHistory.ts'
import { readTakeout } from '../digital/takeout.ts'

// What runs off the main thread (run.ts): reading and parsing big files. The server shares Electron's main process
// with the window and the activity recorder, so anything slow here would freeze the window and leave holes in the
// recording. Jobs take and return plain data (they are copied to and from the worker) and never open the app's
// databases: what they read is written by the caller, back on the main thread.

export const jobs = {
  /** An SMS backup, WhatsApp export or mbox → messages. */
  parseComms: parseCommsFile,
  /** The same from a file on disk, read piece by piece. */
  parseCommsPath,
  /** New visits in a Chrome History file, and whether the profile was reset since the last read. */
  readChromeVisits: readNewVisits,
  /** A YouTube Takeout → watch history items. */
  readTakeout,
  /** A Claude export or Gemini Takeout → chats. */
  parseAiUpload,
}

export type Jobs = typeof jobs
export type JobName = keyof Jobs
