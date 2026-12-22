// A theme's colours, shared by the page (src/themes/) and the server, which reads user themes from the data folder's
// themes/ (server/routes/themes.ts).

export type ThemeKind = 'dark' | 'light'

/** Every colour a theme sets. A user theme may leave any out: it takes them from the built-in theme of its kind. */
export interface ThemeColors {
  /** The page behind everything, and the darker step used for bars (top bar, tab bars). */
  bg: string
  bg2: string
  /** Cards, dialogs, menus; and the step for hovered or pressed parts of them. */
  surface: string
  surface2: string
  border: string
  text: string
  textMuted: string
  textFaint: string
  /** Links, focus, the selected thing; and text drawn on top of it. */
  accent: string
  accentText: string
  /** Dates and headings; tags. */
  date: string
  tag: string
  danger: string
  success: string
  warning: string
  /** The logs' default categories: design, build, fabrication, dev, notes. */
  catDesign: string
  catBuild: string
  catFab: string
  catDev: string
  catNotes: string
  /** Behind code and preformatted text. */
  codeBg: string
}

export const THEME_COLOR_KEYS = [
  'bg', 'bg2', 'surface', 'surface2', 'border', 'text', 'textMuted', 'textFaint', 'accent', 'accentText', 'date', 'tag', 'danger', 'success', 'warning',
  'catDesign', 'catBuild', 'catFab', 'catDev', 'catNotes', 'codeBg',
] as const satisfies readonly (keyof ThemeColors)[]

/** A theme file in the data folder's themes/: `{ "name": "...", "kind": "dark", "colors": { "bg": "#101418", ... } }`. */
export interface UserThemeDTO {
  /** `user:<file name without .json>`. */
  id: string
  name: string
  kind: ThemeKind
  colors: Partial<ThemeColors>
}

/** Colours are #rgb, #rrggbb or #rrggbbaa: nothing else is let into the page's styles. */
export const isHexColor = (v: unknown): v is string => typeof v === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)
