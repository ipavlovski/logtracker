import type { ThemeColors, ThemeKind, UserThemeDTO } from '../../shared/themes.ts'

// The built-in themes. "dark" and "light" are the two the app always had (and what a user theme of that kind starts
// from); the rest are well-known editor palettes. User themes come from the data folder (state.ts).

export interface Theme {
  id: string
  name: string
  kind: ThemeKind
  colors: ThemeColors
  /** From the data folder's themes/. */
  user?: boolean
}

const c = (
  bg: string, bg2: string, surface: string, surface2: string, border: string, text: string, textMuted: string, textFaint: string,
  accent: string, accentText: string, date: string, tag: string, danger: string, success: string, warning: string,
  cats: [string, string, string, string, string], codeBg: string,
): ThemeColors => ({
  bg, bg2, surface, surface2, border, text, textMuted, textFaint, accent, accentText, date, tag, danger, success, warning,
  catDesign: cats[0], catBuild: cats[1], catFab: cats[2], catDev: cats[3], catNotes: cats[4], codeBg,
})

export const BUILT_IN: Theme[] = [
  {
    // One Dark (VS Code), with the backgrounds pushed a step darker.
    id: 'dark', name: 'One Dark', kind: 'dark',
    colors: c('#1e2127', '#191c21', '#252930', '#2c313a', '#31363f', '#c8ccd4', '#7f848e', '#5c6370', '#61afef', '#1e2127', '#d19a66', '#c678dd', '#e06c75', '#98c379', '#e5c07b',
      ['#e06c75', '#d19a66', '#e5c07b', '#56b6c2', '#98c379'], '#16181d'),
  },
  {
    id: 'light', name: 'Paper', kind: 'light',
    colors: c('#f7f7f4', '#ecece7', '#ffffff', '#f0f0eb', '#dcdcd5', '#20242b', '#687080', '#9aa0aa', '#2c7f91', '#ffffff', '#2f7a78', '#2f7a78', '#c0502f', '#3a8a52', '#a8601e',
      ['#b5485d', '#a8601e', '#8c6d0b', '#1f6f9a', '#4f7f2a'], '#eeeee8'),
  },
  {
    id: 'nord', name: 'Nord', kind: 'dark',
    colors: c('#2e3440', '#272c36', '#3b4252', '#434c5e', '#4c566a', '#d8dee9', '#9aa5b8', '#6b7890', '#88c0d0', '#2e3440', '#ebcb8b', '#b48ead', '#bf616a', '#a3be8c', '#ebcb8b',
      ['#bf616a', '#d08770', '#ebcb8b', '#88c0d0', '#a3be8c'], '#272c36'),
  },
  {
    id: 'monokai', name: 'Monokai', kind: 'dark',
    colors: c('#272822', '#1e1f1c', '#2f302a', '#3a3b34', '#414339', '#f8f8f2', '#a59f85', '#75715e', '#66d9ef', '#272822', '#fd971f', '#ae81ff', '#f92672', '#a6e22e', '#e6db74',
      ['#f92672', '#fd971f', '#e6db74', '#66d9ef', '#a6e22e'], '#1e1f1c'),
  },
  {
    id: 'solarized-dark', name: 'Solarized Dark', kind: 'dark',
    colors: c('#002b36', '#00212b', '#073642', '#0a4250', '#164552', '#93a1a1', '#657b83', '#4f6a73', '#268bd2', '#002b36', '#b58900', '#d33682', '#dc322f', '#859900', '#b58900',
      ['#dc322f', '#cb4b16', '#b58900', '#2aa198', '#859900'], '#00212b'),
  },
  {
    id: 'solarized-light', name: 'Solarized Light', kind: 'light',
    colors: c('#fdf6e3', '#eee8d5', '#fffdf5', '#f3edd9', '#ddd6c1', '#586e75', '#839496', '#a7b1b0', '#268bd2', '#fdf6e3', '#b58900', '#d33682', '#dc322f', '#859900', '#b58900',
      ['#dc322f', '#cb4b16', '#9a7600', '#2aa198', '#859900'], '#eee8d5'),
  },
  {
    id: 'github-light', name: 'GitHub Light', kind: 'light',
    colors: c('#ffffff', '#f6f8fa', '#ffffff', '#f6f8fa', '#d0d7de', '#1f2328', '#656d76', '#8c959f', '#0969da', '#ffffff', '#9a6700', '#8250df', '#cf222e', '#1a7f37', '#9a6700',
      ['#cf222e', '#bc4c00', '#9a6700', '#0969da', '#1a7f37'], '#f6f8fa'),
  },
  {
    id: 'high-contrast', name: 'High Contrast', kind: 'dark',
    colors: c('#000000', '#000000', '#0a0a0a', '#1a1a1a', '#6fc3df', '#ffffff', '#d4d4d4', '#a0a0a0', '#ffd700', '#000000', '#ffa657', '#d2a8ff', '#ff6b6b', '#56d364', '#ffd700',
      ['#ff7b72', '#ffa657', '#ffd700', '#79c0ff', '#56d364'], '#0a0a0a'),
  },
]

export const baseOf = (kind: ThemeKind) => BUILT_IN.find((t) => t.id === kind)!

/** A theme from the data folder: its colours over the built-in theme of its kind. */
export const fromUser = (u: UserThemeDTO): Theme => ({ id: u.id, name: u.name, kind: u.kind, colors: { ...baseOf(u.kind).colors, ...u.colors }, user: true })

// ── as CSS ───────────────────────────────────────────────────────────────────────────────────────────────────

const VAR: Record<keyof ThemeColors, string> = {
  bg: '--bg', bg2: '--bg-2', surface: '--surface', surface2: '--surface-2', border: '--border', text: '--text', textMuted: '--text-muted', textFaint: '--text-faint',
  accent: '--accent', accentText: '--accent-text', date: '--date', tag: '--tag', danger: '--danger', success: '--success', warning: '--warning',
  catDesign: '--cat-design', catBuild: '--cat-build', catFab: '--cat-fab', catDev: '--cat-dev', catNotes: '--cat-notes', codeBg: '--code-bg',
}

/** #rgb / #rrggbb(aa) → "r g b". */
function channels(hex: string): string {
  const h = hex.length < 6 ? [...hex.slice(1, 4)].map((x) => x + x).join('') : hex.slice(1, 7)
  const n = parseInt(h, 16)
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`
}

/** Every CSS variable the theme sets (src/styles/global.css lists them): its colours, and the washes made from them. */
export function cssVars(t: Theme): Record<string, string> {
  const dark = t.kind === 'dark'
  const vars: Record<string, string> = {}
  for (const k of Object.keys(VAR) as (keyof ThemeColors)[]) vars[VAR[k]] = t.colors[k]
  vars['--selection'] = `rgb(${channels(t.colors.accent)} / ${dark ? 0.14 : 0.12})`
  vars['--flash'] = `rgb(${channels(t.colors.warning)} / ${dark ? 0.22 : 0.3})`
  vars['--mark'] = `rgb(${channels(t.colors.warning)} / ${dark ? 0.3 : 0.4})`
  vars['--shadow'] = dark ? '0 10px 36px rgb(0 0 0 / 0.55)' : '0 8px 32px rgb(0 0 0 / 0.15)'
  vars['--scrim'] = dark ? 'rgb(0 0 0 / 0.5)' : 'rgb(0 0 0 / 0.3)'
  return vars
}
