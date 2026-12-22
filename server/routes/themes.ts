import { Hono } from 'hono'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { isHexColor, THEME_COLOR_KEYS, type ThemeColors, type UserThemeDTO } from '../../shared/themes.ts'
import { DATA_DIR } from '../db/client.ts'

// User themes: one JSON file each in <data folder>/themes/. Read every time they are asked for, so saving a file and
// reopening the theme picker is enough to see it.

export const THEMES_DIR = path.join(DATA_DIR, 'themes')

const README = `Themes for Logtracker
=====================

Each .json file in this folder is a theme, listed in Settings → Appearance and in the theme picker (Ctrl+Shift+T)
under its "name". Save the file and open the picker again to see a change.

  {
    "name": "My theme",
    "kind": "dark",
    "colors": {
      "bg": "#101418",
      "accent": "#ff9d5c"
    }
  }

"kind" is "dark" or "light". Colours you leave out come from the built-in One Dark (dark) or Paper (light) theme.
Colours are hex: #rgb, #rrggbb or #rrggbbaa.

  bg, bg2             the page, and the darker bars (top bar, tab bars)
  surface, surface2   cards and dialogs, and their hovered parts
  border
  text, textMuted, textFaint
  accent, accentText  links, focus, selection; text on top of the accent
  date, tag           dates and headings; tags
  danger, success, warning
  catDesign, catBuild, catFab, catDev, catNotes   the logs' default categories
  codeBg              behind code
`

/** Reads one theme file; null (with the reason logged) when it isn't a theme. */
function readTheme(file: string): UserThemeDTO | null {
  try {
    const raw = JSON.parse(readFileSync(path.join(THEMES_DIR, file), 'utf8')) as { name?: unknown; kind?: unknown; colors?: Record<string, unknown> }
    const base = file.replace(/\.json$/i, '')
    const colors: Partial<ThemeColors> = {}
    for (const k of THEME_COLOR_KEYS) {
      const v = raw.colors?.[k]
      if (v === undefined) continue
      if (!isHexColor(v)) throw new Error(`colors.${k} must be a hex colour like #1e2127`)
      colors[k] = v
    }
    return { id: `user:${base}`, name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 60) : base, kind: raw.kind === 'light' ? 'light' : 'dark', colors }
  } catch (err) {
    console.warn(`theme ${file}: ${(err as Error).message}`)
    return null
  }
}

export function listUserThemes(): UserThemeDTO[] {
  if (!existsSync(THEMES_DIR)) {
    mkdirSync(THEMES_DIR, { recursive: true })
    writeFileSync(path.join(THEMES_DIR, 'README.txt'), README)
  }
  return readdirSync(THEMES_DIR)
    .filter((f) => /\.json$/i.test(f))
    .sort()
    .flatMap((f) => readTheme(f) ?? [])
}

export const themeRoutes = new Hono().get('/themes', (c) => c.json({ themes: listUserThemes() }))
