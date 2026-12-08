// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EDITING_TOOLS,
  formatToolVersion,
  getEditingToolReleases,
  lastPageFromLinkHeader,
  parseOfflineEditorManifest,
  pickDictaDownloads,
  pickExeDownload,
  versionedFileName,
} from './editingToolReleases'

let fetchMock
beforeEach(() => { fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock); vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

const jsonResponse = (data, link = null) => ({
  ok: true,
  status: 200,
  json: async () => data,
  headers: new Headers(link ? { link } : {}),
})
const release = (tag, extra = {}) => ({
  tag_name: tag,
  published_at: '2026-08-31T11:37:39Z',
  html_url: `https://github.com/x/releases/tag/${tag}`,
  assets: [{ name: 'Tool.dotm', browser_download_url: 'https://downloads.example/Tool.dotm' }],
  ...extra,
})
const commitsLink = last =>
  `<https://api.github.com/repositories/1/commits?path=index.html&sha=main&per_page=1&page=2>; rel="next", ` +
  `<https://api.github.com/repositories/1/commits?path=index.html&sha=main&per_page=1&page=${last}>; rel="last"`

describe('pure helpers', () => {
  it('reads the total count from the rel="last" link', () => {
    expect(lastPageFromLinkHeader(commitsLink(37))).toBe(37)
    expect(lastPageFromLinkHeader('<https://api.github.com/x?page=2>; rel="next"')).toBeNull()
    expect(lastPageFromLinkHeader(null)).toBeNull()
    expect(lastPageFromLinkHeader('<not a url>; rel="last"')).toBeNull()
  })

  it('shows tags without the leading v', () => {
    expect(formatToolVersion('v1.0.4')).toBe('1.0.4')
    expect(formatToolVersion('3.7.2')).toBe('3.7.2')
    expect(formatToolVersion('37')).toBe('37')
    expect(formatToolVersion('vNext')).toBe('vNext')
    expect(formatToolVersion(null)).toBe('')
  })

  it('names downloads with the version, and falls back to the plain name', () => {
    expect(versionedFileName('מנהל-הקישורים-אוצריא', '37')).toBe('מנהל-הקישורים-אוצריא-v37.html')
    expect(versionedFileName('מעבד כותרות ומחלק קבצים', 'v3.3.89', ' ')).toBe('מעבד כותרות ומחלק קבצים v3.3.89.html')
    expect(versionedFileName('מקשר-הערות-אוטומטי', undefined)).toBe('מקשר-הערות-אוטומטי.html')
  })

  it('picks the Dicta installer and portable exe by name', () => {
    const assets = [
      { name: 'EditingDictaBooks-Installation-3.7.2.exe', url: 'https://d/installer.exe' },
      { name: 'EditingDictaBooks-3.7.2.exe', url: 'https://d/portable.exe' },
    ]
    expect(pickDictaDownloads(assets)).toEqual({ installer: 'https://d/installer.exe', portable: 'https://d/portable.exe' })
    expect(pickDictaDownloads(undefined)).toEqual({ installer: null, portable: null })
  })

  it('picks the exe of OrechMenachemPy, whose name changes with every version', () => {
    expect(pickExeDownload([
      { name: 'notes.txt', url: 'https://d/notes.txt' },
      { name: 'OrechMenachem_v1.0.6.exe', url: 'https://d/OrechMenachem_v1.0.6.exe' },
    ])).toBe('https://d/OrechMenachem_v1.0.6.exe')
    expect(pickExeDownload([])).toBeNull()
    expect(pickExeDownload(undefined)).toBeNull()
  })

  it('accepts only a well-formed offline editor manifest', () => {
    expect(parseOfflineEditorManifest({ version: 4, releasedAt: '2026-12-02T10:00:00.000Z', fileName: 'dicta-editor-offline-v4.html' }))
      .toEqual({ version: '4', publishedAt: '2026-12-02T10:00:00.000Z', fileName: 'dicta-editor-offline-v4.html' })
    expect(parseOfflineEditorManifest({ version: 4, releasedAt: '2026-12-02T10:00:00.000Z', fileName: '../x.html' }).fileName)
      .toBe('dicta-editor-offline-v4.html')
    expect(parseOfflineEditorManifest({ version: 0, releasedAt: '2026-12-02T10:00:00.000Z' })).toBeNull()
    expect(parseOfflineEditorManifest({ version: 2, releasedAt: 'yesterday' })).toBeNull()
    expect(parseOfflineEditorManifest(null)).toBeNull()
  })
})

describe('getEditingToolReleases', () => {
  it('uses the latest release for release tools and the commit history for file tools', async () => {
    fetchMock.mockImplementation(async url => {
      if (url.includes('/commits?')) {
        return jsonResponse([{ commit: { committer: { date: '2026-11-27T10:23:18Z' } } }], commitsLink(37))
      }
      return jsonResponse(release('v1.0.4'))
    })
    const releases = await getEditingToolReleases()
    expect(Object.keys(releases).sort()).toEqual(Object.keys(EDITING_TOOLS).sort())
    expect(releases.orechMenachem).toEqual({
      version: 'v1.0.4',
      publishedAt: '2026-08-31T11:37:39Z',
      url: 'https://github.com/x/releases/tag/v1.0.4',
      assets: [{ name: 'Tool.dotm', url: 'https://downloads.example/Tool.dotm' }],
    })
    expect(releases.otzariaLinker).toMatchObject({ version: '37', publishedAt: '2026-11-27T10:23:18Z' })
    const urls = fetchMock.mock.calls.map(([url]) => url)
    expect(urls).toContain('https://api.github.com/repos/Otzaria/EditingDictaBooks/releases/latest')
    expect(urls).toContain('https://api.github.com/repos/Otzaria/OtzariaLinker/commits?path=index.html&sha=main&per_page=1')
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ headers: { 'User-Agent': 'Otzaria-Website' }, next: { revalidate: 900 } })
  })

  it('counts a single commit when there is no Link header', async () => {
    fetchMock.mockResolvedValue(jsonResponse([{ commit: { committer: { date: '2026-03-17T13:03:17Z' } } }]))
    const releases = await getEditingToolReleases({ linkNotes: EDITING_TOOLS.linkNotes })
    expect(releases.linkNotes.version).toBe('1')
  })

  it('isolates a failing tool', async () => {
    fetchMock.mockImplementation(async url =>
      url.includes('Orech-Menachem') ? { ok: false, status: 404 } : jsonResponse(release('3.7.2')))
    const releases = await getEditingToolReleases({
      dictaEditor: EDITING_TOOLS.dictaEditor,
      orechMenachem: EDITING_TOOLS.orechMenachem,
    })
    expect(releases.dictaEditor.version).toBe('3.7.2')
    expect(releases.orechMenachem).toBeNull()
  })

  it('treats malformed GitHub data as a failure of that tool', async () => {
    fetchMock.mockImplementation(async url =>
      url.includes('/commits?') ? jsonResponse({ message: 'Not Found' }) : jsonResponse(release('3.7.2', { tag_name: 42 })))
    await expect(getEditingToolReleases({
      dictaEditor: EDITING_TOOLS.dictaEditor,
      linkNotes: EDITING_TOOLS.linkNotes,
    })).rejects.toThrow('every editing tool')
  })

  it('wraps every tool in the given cache by its key', async () => {
    fetchMock.mockResolvedValue(jsonResponse(release('3.7.2')))
    const keys = []
    const cache = vi.fn((key, produce) => { keys.push(key); return produce() })
    await getEditingToolReleases({ dictaEditor: EDITING_TOOLS.dictaEditor, orechMenachem: EDITING_TOOLS.orechMenachem }, { cache })
    expect(keys).toEqual(['dictaEditor', 'orechMenachem'])
  })

  it('throws when every tool failed', async () => {
    fetchMock.mockRejectedValue(new Error('offline'))
    await expect(getEditingToolReleases()).rejects.toThrow('every editing tool')
  })
})
