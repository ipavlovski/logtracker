import { describe, expect, it } from 'vitest'
import { parseReleases } from './releases.ts'
import { bump, compareVersions, devSemver, devSeries, nextDevNumber, previewSemver, sortDevTags, sortTags, tagVersion, versionLabel } from './versions.ts'

describe('versions', () => {
  it('numbers dev builds after the release they follow', () => {
    expect(devSeries('0.5.0')).toBe('0.5.0')
    expect(devSeries('0.2.3')).toBe('0.2.3')
    const tags = ['v0.1.0', 'v0.2.0.1', 'v0.2.0.2', 'v0.2.0.10', 'v0.1.0.7', 'v0.2.0.x', 'other']
    expect(nextDevNumber('0.2.0', tags)).toBe(11)
    expect(nextDevNumber('0.3.0', tags)).toBe(1)
    // Semver inside the app: a prerelease of the next patch, so newer than the release and older than the next one.
    expect(devSemver('0.5.0', 3)).toBe('0.5.1-dev.3')
    expect(previewSemver('0.5.0', 3)).toBe('0.5.1-preview.3')
    expect(compareVersions(devSemver('0.5.0', 1), '0.5.0')).toBeGreaterThan(0)
    expect(compareVersions(devSemver('0.5.0', 9), '0.5.1')).toBeLessThan(0)
    expect(compareVersions(devSemver('0.5.0', 9), '0.6.0')).toBeLessThan(0)
  })

  it('bumps releases', () => {
    expect(['major', 'minor', 'patch'].map((k) => bump('1.4.2', k as 'major'))).toEqual(['2.0.0', '1.5.0', '1.4.3'])
    expect(() => bump('0.2.0.1', 'minor')).toThrow()
  })

  it('maps tags to app versions and labels', () => {
    expect(tagVersion('v0.2.0')).toBe('0.2.0')
    expect(tagVersion('v0.2.0.3')).toBe('0.2.1-dev.3')
    expect(tagVersion('v0.2')).toBeNull()
    expect(tagVersion('0.2.0')).toBeNull()
    expect(versionLabel('0.2.1-dev.3')).toBe('0.2.0.3')
    expect(versionLabel('0.2.1-preview.4')).toBe('0.2.0.4-preview')
    expect(versionLabel(tagVersion('v0.5.0.1')!)).toBe('0.5.0.1')
    expect(versionLabel('0.2.0')).toBe('0.2.0')
  })

  it('orders dev builds after the release they follow', () => {
    const sorted = ['0.2.0', '0.2.0-dev.10', '0.1.0', '0.2.0-dev.2', '0.3.0-dev.1', '0.1.1'].sort(compareVersions)
    expect(sorted).toEqual(['0.1.0', '0.1.1', '0.2.0-dev.2', '0.2.0-dev.10', '0.2.0', '0.3.0-dev.1'])
    expect(sortTags(['v0.2.0', 'v0.2.0.10', 'junk', 'v0.2.0.2', 'v0.1.0', 'v0.3.0'])).toEqual(['v0.1.0', 'v0.2.0', 'v0.2.0.2', 'v0.2.0.10', 'v0.3.0'])
    expect(sortDevTags(['v0.2.0.10', 'v0.2.0', 'v0.2.0.2', 'v0.1.0.9'])).toEqual(['v0.1.0.9', 'v0.2.0.2', 'v0.2.0.10'])
  })

  it('reads GitHub releases, skipping drafts and other tags', () => {
    const list = [
      { tag_name: 'v0.2.0.2', name: 'Logtracker 0.2.0.2 (dev build)', body: '## Changes', prerelease: true, draft: false, published_at: '2026-10-03T12:00:00Z', html_url: 'u' },
      { tag_name: 'v0.2.0.3', draft: true },
      { tag_name: 'nightly', draft: false },
      { tag_name: 'v0.1.0', name: '', body: null, draft: false, published_at: '2026-10-01T12:00:00Z', html_url: 'v' },
    ]
    expect(parseReleases(list).map((r) => [r.tag, r.version, r.dev, r.title])).toEqual([
      ['v0.2.0.2', '0.2.1-dev.2', true, 'Logtracker 0.2.0.2 (dev build)'],
      ['v0.1.0', '0.1.0', false, 'v0.1.0'],
    ])
  })
})
