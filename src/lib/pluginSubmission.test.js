// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { formatPluginForPublic } from './pluginSubmission'

const base = {
  _id: { toString: () => '0123456789abcdef01234567' },
  name: 'בדיקה',
  slug: 'test',
  version: '2.0.0',
  status: 'stable',
  compatibleWith: '0.9.96',
  pluginFileExt: '.otzplugin',
  updatedAt: new Date('2026-08-01T00:00:00Z'),
  versions: []
}

describe('formatPluginForPublic hasService', () => {
  it('is false for regular plugins and true only for service plugins', () => {
    expect(formatPluginForPublic(base).hasService).toBe(false)
    expect(formatPluginForPublic({ ...base, hasService: true }).hasService).toBe(true)
    expect(formatPluginForPublic({ ...base, hasService: 'true' }).hasService).toBe(false)
  })

  it('converted but unpublished service plugin: public hasService false, owner flag stays true', () => {
    const awaiting = { ...base, hasService: true, isApproved: true, serviceState: { lastRegularVersion: '1.0.0' } }
    expect(formatPluginForPublic(awaiting)).toMatchObject({ hasService: false, hasServiceSubmission: true })
    const published = { ...awaiting, serviceState: { lastRegularVersion: '1.0.0', currentPluginReview: 'r1' } }
    expect(formatPluginForPublic(published)).toMatchObject({ hasService: true, hasServiceSubmission: true })
    // select צר בלי שדות המצב: כשל בטוח — נשאר תוסף שירות
    expect(formatPluginForPublic({ ...base, hasService: true, isApproved: true })).toMatchObject({ hasService: true })
    expect(formatPluginForPublic(base)).toMatchObject({ hasService: false, hasServiceSubmission: false })
  })
})
