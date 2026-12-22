import { describe, expect, it } from 'vitest'
import { isHexColor, THEME_COLOR_KEYS } from '../../shared/themes.ts'
import { baseOf, BUILT_IN, cssVars, fromUser } from './themes.ts'

describe('themes', () => {
  it('has unique ids, and every colour of every built-in theme is a hex colour', () => {
    expect(new Set(BUILT_IN.map((t) => t.id)).size).toBe(BUILT_IN.length)
    for (const t of BUILT_IN) for (const k of THEME_COLOR_KEYS) expect(isHexColor(t.colors[k]), `${t.id}.${k}`).toBe(true)
  })

  it('sets the same CSS variables whatever the theme', () => {
    const names = (id: string) => Object.keys(cssVars(BUILT_IN.find((t) => t.id === id)!)).sort()
    for (const t of BUILT_IN) expect(names(t.id)).toEqual(names('dark'))
    expect(cssVars(baseOf('dark'))['--selection']).toBe('rgb(97 175 239 / 0.14)')
  })

  it('fills a user theme from the built-in theme of its kind', () => {
    const t = fromUser({ id: 'user:mine', name: 'Mine', kind: 'light', colors: { accent: '#f00' } })
    expect(t.colors.accent).toBe('#f00')
    expect(t.colors.bg).toBe(baseOf('light').colors.bg)
    expect(cssVars(t)['--selection']).toBe('rgb(255 0 0 / 0.12)')
  })

  it('accepts only hex colours', () => {
    expect(['#fff', '#1e2127', '#1e2127cc'].every(isHexColor)).toBe(true)
    expect(['red', '#12', 'url(x)', '#1e2127;}', 5].some(isHexColor)).toBe(false)
  })
})
