// What the server, the page and the MCP server exchange.

/** A gallery item: an image, gif or video, told apart by `mime`. */
export interface ImageDTO {
  id: string
  url: string
  mime: string
}

export const isVideo = (m: { mime: string }) => m.mime.startsWith('video/')

export interface TagInfo {
  path: string
  /** Videos tagged with exactly this path. */
  active: number
  /** Always 0 (kept for the tag helpers' shape). */
  archived: number
}

export interface YtPlaylistDTO {
  id: string
  title: string
  channel: string | null
  /** Videos in the playlist at the last import. */
  count: number | null
  lastImportAt: number | null
  lastError: string | null
  /** While an import runs: listing the playlist, then (Data API) fetching new videos' details. */
  progress: { phase: 'listing' | 'details'; done: number; total: number } | null
}

/** A video in the listing. */
export interface YtVideoSummary {
  id: string
  title: string
  channel: string
  channelUrl: string | null
  channelAvatar: string | null
  /** "15:25", as YouTube shows it. */
  duration: string | null
  /** "3.7M views", as of the last import. */
  views: string | null
  /** "4 years ago" as of an import without an API key; publishedAt (epoch ms) comes from the Data API. */
  published: string | null
  publishedAt: number | null
  /**
   * The thumbnail downloaded into the library (largest YouTube has), and a 480×360 one for the grid; null until
   * downloaded (show YouTube's own meanwhile). thumbSize: maxres = 1280×720, sd = 640×480, hq = 480×360, none =
   * YouTube has none.
   */
  thumbUrl: string | null
  thumbSmallUrl: string | null
  thumbSize: 'maxres' | 'sd' | 'hq' | 'none' | null
  /**
   * When it was added to a playlist (epoch ms) and that local day: from the Data API, or without an API key,
   * when an import first saw it.
   */
  addedAt: number
  addedDate: string
  /** First imported (epoch ms). */
  importedAt: number
  /** The video's category path ("build/well", shown as $build/well); null = uncategorized. */
  category: string | null
  /** The user's own tag paths (shown as #path), in order. */
  tags: string[]
  /** Notes or images were added. */
  hasNotes: boolean
}

export type YtImageSection = 'notes' | 'comments'

export interface YtVideoDTO extends YtVideoSummary {
  /** Markdown. */
  notes: string
  /** Notes image shown large. */
  activeImageId: string | null
  images: ImageDTO[]
  /** Comments worth keeping (markdown), with their screenshots. */
  comments: string
  commentsActiveImageId: string | null
  commentImages: ImageDTO[]
}

export interface YtLibraryDTO {
  videos: YtVideoSummary[]
  /** Every category, with how many videos are in exactly that path. */
  categories: TagInfo[]
  /** Every tag, with how many videos carry exactly that path. */
  tags: TagInfo[]
}

export interface YtSettingsDTO {
  auto: boolean
  /** The key's last characters ("…x7Qa"), or null without one. */
  apiKey: string | null
  /** The key comes from YOUTUBE_API_KEY, not the settings window. */
  apiKeyFromEnv: boolean
}

export interface YtImportResult {
  playlistId: string
  title: string
  /** Videos in the playlist now. */
  found: number
  /** New to the catalog. */
  added: number
  /** Known videos whose added date moved earlier (a real date from the Data API). */
  redated: number
  /** Private or deleted videos in the playlist, left out. */
  unavailable: number
  /** Added dates came from the Data API (an API key is set). */
  dated: boolean
  error: string | null
}

/** Thumbnail downloads (they run in the background after an import). */
export interface YtThumbStatus {
  running: boolean
  done: number
  total: number
  /** Failed this run; tried again at the next import or start. */
  failed: number
  /** Videos still without a downloaded thumbnail. */
  pending: number
  error: string | null
}

export interface UpdateYtVideoBody {
  notes?: string
  comments?: string
  /** null clears it. */
  category?: string | null
  tags?: string[]
  activeImageId?: string | null
  commentsActiveImageId?: string | null
}
