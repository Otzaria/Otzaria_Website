// @vitest-environment node
/**
 * טסטים לשכבת הגישה ל-GitHub של צ'אט ה-AI (githubApi.js), מול fetch מדומה.
 * הטוקן (lib/github/botToken) מדומה; כל השאר — הקוד האמיתי. המודול נטען מחדש בכל טסט, כי רשימת המאגרים
 * נשמרת בזיכרון ל-10 דקות.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const tok = vi.hoisted(() => ({ value: 'test-token', urls: [] }))

vi.mock('@/lib/github/botToken', () => ({
  getGithubToken: () => tok.value,
  resolveGithubToken: async (t, url) => {
    tok.urls.push(url)
    return typeof t === 'function' ? t(url) : t
  },
}))

const json = (status, data, headers = {}) =>
  new Response(data === undefined ? null : JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } })

/** fetch מדומה: handler(url, init) → Response; כל קריאה נרשמת */
function stubFetch(handler) {
  const calls = []
  const fn = vi.fn(async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', headers: init.headers || {}, body: init.body === undefined ? undefined : JSON.parse(init.body), signal: init.signal })
    return handler(url, init)
  })
  vi.stubGlobal('fetch', fn)
  return calls
}

const ghRepo = (name, extra = {}) => ({
  name,
  description: `${name} desc`,
  private: false,
  archived: false,
  fork: false,
  default_branch: 'main',
  language: 'Dart',
  pushed_at: '2026-12-01T00:00:00Z',
  html_url: `https://github.com/Otzaria/${name}`,
  ...extra,
})

const ORG_REPOS = [
  ghRepo('otzaria'),
  ghRepo('Otzaria_Website', { default_branch: 'master', language: 'JavaScript' }),
  ghRepo('secret-ok', { private: true }),
  ghRepo('secret-no', { private: true }),
  ghRepo('old-stuff', { archived: true }),
  ghRepo('forked', { fork: true, description: null, default_branch: undefined, language: null, pushed_at: null }),
]

/** רשימת הארגון בעמודים של 100 (כמו GitHub) */
function orgReposHandler(all = ORG_REPOS) {
  return (url) => {
    const u = new URL(url)
    if (u.pathname !== '/orgs/Otzaria/repos') return json(404, { message: 'Not Found' })
    const page = Number(u.searchParams.get('page'))
    return json(200, all.slice((page - 1) * 100, page * 100))
  }
}

let api

beforeEach(async () => {
  tok.value = 'test-token'
  tok.urls = []
  vi.resetModules()
  api = await import('./githubApi.js')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('gh: הבקשה', () => {
  it('GET: כתובת, כותרות וטוקן, בלי גוף ובלי Content-Type', async () => {
    const calls = stubFetch(() => json(200, { ok: 1 }))
    expect(await api.gh('/repos/Otzaria/otzaria')).toEqual({ ok: 1 })
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://api.github.com/repos/Otzaria/otzaria')
    expect(calls[0].method).toBe('GET')
    expect(calls[0].body).toBeUndefined()
    expect(calls[0].headers).toEqual({
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'otzaria-ai',
      Authorization: 'Bearer test-token',
    })
    // הטוקן מבוקש לפי הבעלים (הארגון) — ספק הבוט שומר טוקן התקנה לכל בעלים
    expect(tok.urls).toEqual(['https://api.github.com/repos/Otzaria/x'])
  })

  it('POST: גוף JSON עם Content-Type, ו-Accept מותאם', async () => {
    const calls = stubFetch(() => json(201, { sha: 'abc' }))
    await api.gh('/repos/Otzaria/otzaria/git/blobs', { method: 'POST', body: { content: 'שלום', encoding: 'utf-8' }, accept: 'application/vnd.github.text-match+json' })
    expect(calls[0].method).toBe('POST')
    expect(calls[0].body).toEqual({ content: 'שלום', encoding: 'utf-8' })
    expect(calls[0].headers['Content-Type']).toBe('application/json')
    expect(calls[0].headers.Accept).toBe('application/vnd.github.text-match+json')
  })

  it('ספק טוקנים (פונקציה) — הכותרת מקבלת את הטוקן שהוא מחזיר', async () => {
    const provider = vi.fn(async () => 'installation-token')
    tok.value = provider
    const calls = stubFetch(() => json(200, {}))
    await api.gh('/x')
    expect(provider).toHaveBeenCalledWith('https://api.github.com/repos/Otzaria/x')
    expect(calls[0].headers.Authorization).toBe('Bearer installation-token')
  })

  it('בלי טוקן — בלי כותרת Authorization; githubConfigured לפי הטוקן', async () => {
    tok.value = null
    const calls = stubFetch(() => json(200, {}))
    await api.gh('/x')
    expect(calls[0].headers).not.toHaveProperty('Authorization')
    expect(api.githubConfigured()).toBe(false)
    tok.value = 'abc'
    expect(api.githubConfigured()).toBe(true)
    tok.value = async () => 't'
    expect(api.githubConfigured()).toBe(true)
  })

  it('204 → null; raw → טקסט', async () => {
    stubFetch((url) => (url.endsWith('/empty') ? new Response(null, { status: 204 }) : new Response('plain text', { status: 200 })))
    expect(await api.gh('/empty', { method: 'DELETE' })).toBeNull()
    expect(await api.gh('/raw', { raw: true })).toBe('plain text')
  })

  it('מגבלת זמן: AbortSignal.timeout(25s) מועבר ל-fetch, וביטול דוחה את הבקשה', async () => {
    const controller = new AbortController()
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal)
    const calls = stubFetch(
      (url, init) =>
        new Promise((resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(init.signal.reason))
        })
    )
    const pending = api.gh('/slow')
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    expect(timeoutSpy).toHaveBeenCalledWith(25_000)
    expect(calls[0].signal).toBe(controller.signal)
    controller.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))
    const err = await pending.catch((e) => e)
    expect(err).toBeInstanceOf(DOMException)
    expect(err.name).toBe('TimeoutError')
    // לא GithubError: runReadTool מציג אותה כ-"GitHub request failed"
    expect(err).not.toBeInstanceOf(api.GithubError)
  })
})

describe('gh: שגיאות → GithubError עם status', () => {
  const failWith = async (status, body, headers) => {
    stubFetch(() => (typeof body === 'string' ? new Response(body, { status, headers }) : json(status, body, headers)))
    return api.gh('/repos/Otzaria/otzaria/contents/a.txt?ref=main').catch((e) => e)
  }

  it('404 — הודעה עם השיטה, הנתיב בלי query ופירוט GitHub', async () => {
    const err = await failWith(404, { message: 'Not Found' })
    expect(err).toBeInstanceOf(api.GithubError)
    expect(err.status).toBe(404)
    expect(err.message).toBe('GitHub GET /repos/Otzaria/otzaria/contents/a.txt → 404: Not Found')
  })

  it('422 עם errors[] — מצורפים להודעה', async () => {
    const err = await failWith(422, { message: 'Validation Failed', errors: [{ message: 'Reference already exists' }, { code: 'custom' }, {}] })
    expect(err.status).toBe(422)
    expect(err.message).toBe('GitHub GET /repos/Otzaria/otzaria/contents/a.txt → 422: Validation Failed (Reference already exists; custom)')
  })

  it('403 מגבלת קצב / 429 — status נשמר והפירוט מגיע למודל', async () => {
    const err = await failWith(403, { message: 'API rate limit exceeded for installation ID 1.' }, { 'x-ratelimit-remaining': '0' })
    expect(err).toBeInstanceOf(api.GithubError)
    expect(err.status).toBe(403)
    expect(err.message).toMatch(/→ 403: API rate limit exceeded/)
    const err2 = await failWith(429, { message: 'You have exceeded a secondary rate limit.' })
    expect(err2.status).toBe(429)
    expect(err2.message).toMatch(/secondary rate limit/)
  })

  it('גוף שאינו JSON — בלי פירוט', async () => {
    const err = await failWith(502, '<html>Bad gateway</html>')
    expect(err.status).toBe(502)
    expect(err.message).toBe('GitHub GET /repos/Otzaria/otzaria/contents/a.txt → 502')
  })

  it('שגיאת רשת (fetch נדחה) — עוברת כמו שהיא', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed') }))
    await expect(api.gh('/x')).rejects.toThrow('fetch failed')
  })

  it('מקטעי "." / ".." בנתיב נחסמים לפני הבקשה (URL היה מנרמל אותם לנתיב של מאגר אחר)', async () => {
    const calls = stubFetch(() => json(200, { content: 'secret' }))
    for (const p of [
      '/repos/Otzaria/pub/contents/../../secret-no/contents/a.txt',
      '/repos/Otzaria/pub/contents/%2e%2e/%2E%2e/secret-no/contents/a.txt',
      '/repos/Otzaria/pub/contents/.%2e/x',
      '/repos/Otzaria/pub/contents/./a.txt?ref=main',
      '/repos/Otzaria/pub/git/trees/..?recursive=1',
    ]) {
      const err = await api.gh(p).catch((e) => e)
      expect(err, p).toBeInstanceOf(api.GithubError)
      expect(err.status).toBe(400)
      expect(err.message).toMatch(/"\." and "\.\." segments are not allowed/)
    }
    expect(calls).toHaveLength(0)
    // נקודות בתוך שם (לא מקטע שלם) — תקינות
    await api.gh('/repos/Otzaria/pub/contents/.github/a..b/.env?ref=a/../b')
    expect(calls).toHaveLength(1)
  })
})

describe('listOrgRepos', () => {
  it('מיפוי השדות, ברירות מחדל ובקשת העמוד', async () => {
    const calls = stubFetch(orgReposHandler())
    const repos = await api.listOrgRepos()
    expect(calls.map((c) => c.url)).toEqual(['https://api.github.com/orgs/Otzaria/repos?type=all&per_page=100&page=1&sort=pushed'])
    expect(repos).toHaveLength(ORG_REPOS.length)
    expect(repos[0]).toEqual({
      name: 'otzaria',
      description: 'otzaria desc',
      private: false,
      archived: false,
      fork: false,
      defaultBranch: 'main',
      language: 'Dart',
      pushedAt: '2026-12-01T00:00:00Z',
      url: 'https://github.com/Otzaria/otzaria',
    })
    expect(repos.find((r) => r.name === 'forked')).toEqual({
      name: 'forked',
      description: null,
      private: false,
      archived: false,
      fork: true,
      defaultBranch: 'main',
      language: null,
      pushedAt: null,
      url: 'https://github.com/Otzaria/forked',
    })
    expect(repos.find((r) => r.name === 'secret-no').private).toBe(true)
    expect(repos.find((r) => r.name === 'old-stuff').archived).toBe(true)
  })

  it('עמודים: ממשיך כל עוד עמוד מלא (100), עוצר בעמוד חלקי', async () => {
    const many = Array.from({ length: 203 }, (_, i) => ghRepo(`repo-${i}`))
    const calls = stubFetch(orgReposHandler(many))
    const repos = await api.listOrgRepos()
    expect(repos.map((r) => r.name)).toEqual(many.map((r) => r.name))
    expect(calls.map((c) => new URL(c.url).searchParams.get('page'))).toEqual(['1', '2', '3'])
  })

  it('עמוד מלא אחרון ואחריו עמוד ריק — עוצר; ותקרה של 10 עמודים', async () => {
    const calls = stubFetch(orgReposHandler(Array.from({ length: 100 }, (_, i) => ghRepo(`r${i}`))))
    expect(await api.listOrgRepos()).toHaveLength(100)
    expect(calls).toHaveLength(2)

    vi.resetModules()
    api = await import('./githubApi.js')
    const endless = stubFetch((url) => {
      const page = new URL(url).searchParams.get('page')
      return json(200, Array.from({ length: 100 }, (_, i) => ghRepo(`p${page}-${i}`)))
    })
    expect(await api.listOrgRepos()).toHaveLength(1000)
    expect(endless).toHaveLength(10)
  })

  it('מטמון 10 דקות; force עוקף אותו; אחרי התפוגה — נטען שוב', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    const calls = stubFetch(orgReposHandler())
    const first = await api.listOrgRepos()
    expect(await api.listOrgRepos()).toBe(first)
    expect(calls).toHaveLength(1)
    await api.listOrgRepos({ force: true })
    expect(calls).toHaveLength(2)
    now.mockReturnValue(1_000_000 + 10 * 60 * 1000 - 1)
    await api.listOrgRepos()
    expect(calls).toHaveLength(2)
    now.mockReturnValue(1_000_000 + 10 * 60 * 1000 + 1)
    await api.listOrgRepos()
    expect(calls).toHaveLength(3)
  })

  it('כשל באמצע — נזרק ולא נשמר במטמון', async () => {
    let fail = true
    const many = Array.from({ length: 150 }, (_, i) => ghRepo(`repo-${i}`))
    const ok = orgReposHandler(many)
    const calls = stubFetch((url) => (fail && url.includes('page=2') ? json(500, { message: 'boom' }) : ok(url)))
    await expect(api.listOrgRepos()).rejects.toMatchObject({ status: 500 })
    fail = false
    expect(await api.listOrgRepos()).toHaveLength(150)
    expect(calls).toHaveLength(4)
  })
})

describe('accessibleRepos', () => {
  beforeEach(() => stubFetch(orgReposHandler()))

  it('ציבוריים (כולל ארכיון ו-fork) + פרטיים שברשימת ההיתר, בלי תלות באותיות', async () => {
    const names = (await api.accessibleRepos({ privateRepoAllowlist: ['SECRET-OK'] })).map((r) => r.name)
    expect(names).toEqual(['otzaria', 'Otzaria_Website', 'secret-ok', 'old-stuff', 'forked'])
  })

  it('פרטי שלא ברשימה — אף פעם; בלי הגדרות — רק ציבוריים', async () => {
    for (const settings of [undefined, null, {}, { privateRepoAllowlist: [] }, { privateRepoAllowlist: ['secret'] }]) {
      const names = (await api.accessibleRepos(settings)).map((r) => r.name)
      expect(names).not.toContain('secret-no')
      expect(names).not.toContain('secret-ok')
      expect(names).toContain('otzaria')
    }
  })
})

describe('resolveRepo', () => {
  const settings = { privateRepoAllowlist: ['secret-ok'] }
  let calls
  beforeEach(() => {
    calls = stubFetch(orgReposHandler())
  })

  it('מנרמל Otzaria/x, כתובת ואותיות — ומחזיר את השם הקנוני', async () => {
    expect((await api.resolveRepo('otzaria_website', settings)).name).toBe('Otzaria_Website')
    expect((await api.resolveRepo('Otzaria/OTZARIA', settings)).name).toBe('otzaria')
    expect((await api.resolveRepo('https://github.com/otzaria/otzaria_website.git', settings)).name).toBe('Otzaria_Website')
    expect(calls).toHaveLength(1) // מהמטמון
  })

  it('שם לא תקין או ארגון אחר → 400 בלי בקשה', async () => {
    for (const bad of ['someone/otzaria', 'a/b/c', 'bad name', '']) {
      const err = await api.resolveRepo(bad, settings).catch((e) => e)
      expect(err, bad).toBeInstanceOf(api.GithubError)
      expect(err.status).toBe(400)
      expect(err.message).toMatch(/Invalid repository/)
    }
    expect(calls).toHaveLength(0)
  })

  it('מאגר שלא קיים (או שהבוט לא רואה) → 404', async () => {
    const err = await api.resolveRepo('nope', settings).catch((e) => e)
    expect(err.status).toBe(404)
    expect(err.message).toBe(api.repoUnavailableMessage('nope'))
  })

  it('פרטי שלא ברשימת ההיתר — בדיוק כמו מאגר שלא קיים (לא מאשר שהוא קיים), גם לקריאה; ברשימה — מותר', async () => {
    for (const opts of [undefined, { forWrite: true }]) {
      const err = await api.resolveRepo('SECRET-NO', settings, opts).catch((e) => e)
      const missing = await api.resolveRepo('NO-SUCH-REPO', settings, opts).catch((e) => e)
      expect(err).toBeInstanceOf(api.GithubError)
      expect(err.status).toBe(404)
      expect(err.status).toBe(missing.status)
      // השם כפי שהמודל כתב אותו (לא השם הקנוני מ-GitHub, שהיה מסגיר שהמאגר קיים)
      expect(err.message).toBe(api.repoUnavailableMessage('SECRET-NO'))
      expect(missing.message).toBe(api.repoUnavailableMessage('NO-SUCH-REPO'))
    }
    await expect(api.resolveRepo('secret-no', undefined)).rejects.toMatchObject({ status: 404 })
    expect((await api.resolveRepo('secret-ok', settings, { forWrite: true })).private).toBe(true)
  })

  it('ארכיון: קריאה מותרת, כתיבה נדחית', async () => {
    expect((await api.resolveRepo('old-stuff', settings)).archived).toBe(true)
    const err = await api.resolveRepo('old-stuff', settings, { forWrite: true }).catch((e) => e)
    expect(err.status).toBe(403)
    expect(err.message).toBe('Repository "old-stuff" is archived (read-only)')
    expect((await api.resolveRepo('otzaria', settings, { forWrite: true })).name).toBe('otzaria')
  })
})

describe('repoPath / encodePath', () => {
  it('מקודדים כל מקטע בנפרד', () => {
    expect(api.repoPath('Otzaria_Website')).toBe('/repos/Otzaria/Otzaria_Website')
    expect(api.encodePath('ספרים/א ב.txt')).toBe(`${encodeURIComponent('ספרים')}/${encodeURIComponent('א ב.txt')}`)
    expect(api.encodePath('a/b#c?d.txt')).toBe('a/b%23c%3Fd.txt')
    expect(api.encodePath('ai/fix-1')).toBe('ai/fix-1')
  })
})
