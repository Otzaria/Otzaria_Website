// @vitest-environment node
/**
 * טסטים לכלי הגיטהאב של צ'אט ה-AI (githubTools.js + githubApi.js) מול GitHub מדומה בזיכרון.
 *
 * הגבול המדומה הוא HTTP: fetch גלובלי מוחלף ב-GitHub מדומה עם מאגר אובייקטים של git לכל מאגר (blobs / trees /
 * commits / refs) — כך שה-Contents API, ה-Git Data API, compare ו-pulls מתנהגים כמו ב-GitHub, וכתיבה באמת
 * יוצרת קומיט שאפשר לבדוק את תוכנו. נקודות קצה של קריאה בלבד (חיפוש, issues) — תשובות קבועות לפי נתיב.
 * הכתובת מפוענחת ב-new URL — בדיוק כמו ב-fetch האמיתי (כולל נרמול "..").
 * הטוקן (lib/github/botToken) מדומה. המודולים נטענים מחדש בכל טסט (רשימת המאגרים נשמרת בזיכרון 10 דקות).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHash } from 'crypto'

vi.mock('@/lib/github/botToken', () => ({
  getGithubToken: () => 'test-token',
  resolveGithubToken: async (t) => t,
}))

// ===== GitHub מדומה =====

const sha1 = (...parts) => {
  const h = createHash('sha1')
  for (const p of parts) h.update(p)
  return h.digest('hex')
}

const jsonRes = (status, data) => new Response(data === undefined ? null : JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
const notFound = () => jsonRes(404, { message: 'Not Found' })
const unprocessable = (message) => jsonRes(422, { message })

const orgRepo = (name, extra = {}) => ({
  name,
  full_name: `Otzaria/${name}`,
  description: `${name} repository`,
  private: false,
  archived: false,
  fork: false,
  default_branch: 'main',
  language: 'JavaScript',
  pushed_at: '2026-12-01T00:00:00Z',
  html_url: `https://github.com/Otzaria/${name}`,
  ...extra,
})

function createFakeGithub() {
  /** רשימת הארגון (בצורת GitHub) */
  const repos = [
    orgRepo('pub'),
    orgRepo('web', { default_branch: 'master', description: 'The website' }),
    orgRepo('priv-ok', { private: true }),
    orgRepo('priv-no', { private: true }),
    orgRepo('old', { archived: true }),
    orgRepo('forked', { fork: true, language: null }),
  ]
  /** מאגר שם → { objects: Map(sha → אובייקט), refs: Map(branch → sha) } */
  const stores = new Map()
  /** תשובות קבועות: "METHOD path" (מפוענח, בלי "/" בהתחלה) → data | (call) => Response|data */
  const routes = new Map()
  const pulls = []
  /** כל הבקשות: { method, path (כמו שנשלח), segs (מפוענחים), query, body, headers } */
  const calls = []
  /** ווים לפני טיפול בבקשה (לדימוי מרוץ או כשל רשת): (call) => void */
  const before = []
  let commitCounter = 0

  const storeOf = (name) => {
    if (!stores.has(name)) stores.set(name, { objects: new Map(), refs: new Map() })
    return stores.get(name)
  }

  const putBlob = (store, buf) => {
    const sha = sha1('blob ', buf)
    store.objects.set(sha, { type: 'blob', content: Buffer.from(buf) })
    return sha
  }
  const putTree = (store, entries) => {
    const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    const sha = sha1('tree ', JSON.stringify(sorted))
    store.objects.set(sha, { type: 'tree', entries: sorted })
    return sha
  }
  const putCommit = (store, { tree, parents, message }) => {
    const sha = sha1('commit ', JSON.stringify({ tree, parents, message, n: ++commitCounter }))
    store.objects.set(sha, { type: 'commit', tree, parents, message })
    return sha
  }

  /** עץ מקונן מתוך מפה שטוחה path → { mode, sha } */
  const buildTree = (store, flat) => {
    const root = { dirs: new Map(), files: new Map() }
    for (const [path, entry] of flat) {
      const parts = path.split('/')
      let node = root
      for (const d of parts.slice(0, -1)) {
        if (!node.dirs.has(d)) node.dirs.set(d, { dirs: new Map(), files: new Map() })
        node = node.dirs.get(d)
      }
      node.files.set(parts[parts.length - 1], entry)
    }
    const write = (node) => {
      const entries = []
      for (const [name, e] of node.files) entries.push({ name, mode: e.mode, type: 'blob', sha: e.sha })
      for (const [name, child] of node.dirs) entries.push({ name, mode: '040000', type: 'tree', sha: write(child) })
      return putTree(store, entries)
    }
    return write(root)
  }

  /** עץ → מפה שטוחה של הקבצים */
  const flatten = (store, treeSha, prefix = '', out = new Map()) => {
    for (const e of store.objects.get(treeSha).entries) {
      const p = prefix ? `${prefix}/${e.name}` : e.name
      if (e.type === 'tree') flatten(store, e.sha, p, out)
      else out.set(p, { mode: e.mode, sha: e.sha })
    }
    return out
  }

  /** קבצים: path → מחרוזת | Buffer | { content, mode } | { symlink: יעד } */
  const flatFromFiles = (store, files) => {
    const flat = new Map()
    for (const [path, v] of Object.entries(files)) {
      if (v && typeof v === 'object' && !Buffer.isBuffer(v)) {
        if (v.symlink) flat.set(path, { mode: '120000', sha: putBlob(store, Buffer.from(v.symlink)) })
        else flat.set(path, { mode: v.mode || '100644', sha: putBlob(store, Buffer.from(v.content)) })
      } else flat.set(path, { mode: '100644', sha: putBlob(store, Buffer.from(v)) })
    }
    return flat
  }

  const resolveCommit = (store, ref) => {
    if (store.refs.has(ref)) return store.refs.get(ref)
    if (store.objects.get(ref)?.type === 'commit') return ref
    return null
  }

  /** רשומת העץ של נתיב בקומיט (או null) */
  const entryAt = (store, commitSha, path) => {
    let tree = store.objects.get(store.objects.get(commitSha).tree)
    const parts = path.split('/')
    for (let i = 0; i < parts.length; i++) {
      const e = tree.entries.find((x) => x.name === parts[i])
      if (!e) return null
      if (i === parts.length - 1) return { ...e, path }
      if (e.type !== 'tree') return null
      tree = store.objects.get(e.sha)
    }
    return null
  }

  const base64Wrapped = (buf) => buf.toString('base64').replace(/.{1,60}/g, '$&\n')

  const fileMeta = (store, e) => {
    const buf = store.objects.get(e.sha).content
    const big = buf.length > 1_000_000
    return { type: 'file', name: e.path.split('/').pop(), path: e.path, sha: e.sha, size: buf.length, encoding: big ? 'none' : 'base64', content: big ? '' : base64Wrapped(buf) }
  }

  const dirListing = (store, treeSha, prefix) =>
    store.objects.get(treeSha).entries.map((e) => ({
      type: e.type === 'tree' ? 'dir' : e.mode === '120000' ? 'symlink' : 'file',
      name: e.name,
      path: prefix ? `${prefix}/${e.name}` : e.name,
      sha: e.sha,
      size: e.type === 'blob' ? store.objects.get(e.sha).content.length : 0,
    }))

  /** Contents API, כולל ההתנהגות של GitHub בקישור סמלי לקובץ: מחזיר את הקובץ שהוא מצביע עליו */
  const contents = (store, commitSha, path) => {
    if (!path) return dirListing(store, store.objects.get(commitSha).tree, '')
    const e = entryAt(store, commitSha, path)
    if (!e) return null
    if (e.type === 'tree') return dirListing(store, e.sha, path)
    if (e.mode === '120000') {
      const target = store.objects.get(e.sha).content.toString()
      const dir = path.split('/').slice(0, -1)
      const resolved = [...dir, ...target.split('/')].reduce((acc, s) => (s === '..' ? acc.slice(0, -1) : s === '.' ? acc : [...acc, s]), []).join('/')
      const t = entryAt(store, commitSha, resolved)
      if (t && t.type === 'blob' && t.mode !== '120000') return fileMeta(store, t)
      return { type: 'symlink', target, path, name: e.name, sha: e.sha }
    }
    return fileMeta(store, e)
  }

  const isAncestor = (store, anc, sha) => {
    const seen = new Set()
    const stack = [sha]
    while (stack.length) {
      const s = stack.pop()
      if (s === anc) return true
      if (seen.has(s)) continue
      seen.add(s)
      stack.push(...(store.objects.get(s)?.parents || []))
    }
    return false
  }
  const reachable = (store, sha) => {
    const out = new Set()
    const stack = [sha]
    while (stack.length) {
      const s = stack.pop()
      if (out.has(s)) continue
      out.add(s)
      stack.push(...store.objects.get(s).parents)
    }
    return out
  }
  const lineCount = (buf) => (buf.length ? buf.toString().replace(/\n$/, '').split('\n').length : 0)

  function handleGit(call, name, store, obj, p) {
    const { method, query, body } = call
    const arg = p.join('/')
    if (method === 'GET' && obj === 'ref' && p[0] === 'heads') {
      const branch = p.slice(1).join('/')
      const sha = store.refs.get(branch)
      return sha ? jsonRes(200, { ref: `refs/heads/${branch}`, object: { sha, type: 'commit' } }) : notFound()
    }
    if (method === 'GET' && obj === 'commits') {
      const c = store.objects.get(arg)
      if (c?.type !== 'commit') return notFound()
      return jsonRes(200, { sha: arg, tree: { sha: c.tree }, parents: c.parents.map((s) => ({ sha: s })), message: c.message })
    }
    if (method === 'GET' && obj === 'trees') {
      let sha = arg
      const commit = resolveCommit(store, arg)
      if (commit) sha = store.objects.get(commit).tree
      const t = store.objects.get(sha)
      if (t?.type !== 'tree') return notFound()
      if (query.recursive) {
        const entries = []
        const walk = (treeSha, prefix) => {
          for (const e of store.objects.get(treeSha).entries) {
            const path = prefix ? `${prefix}/${e.name}` : e.name
            entries.push({ path, mode: e.mode, type: e.type, sha: e.sha, ...(e.type === 'blob' ? { size: store.objects.get(e.sha).content.length } : {}) })
            if (e.type === 'tree') walk(e.sha, path)
          }
        }
        walk(sha, '')
        return jsonRes(200, { sha, tree: entries, truncated: false })
      }
      return jsonRes(200, { sha, tree: t.entries.map((e) => ({ path: e.name, mode: e.mode, type: e.type, sha: e.sha })), truncated: false })
    }
    if (method === 'GET' && obj === 'blobs') {
      const b = store.objects.get(arg)
      if (b?.type !== 'blob') return notFound()
      return jsonRes(200, { sha: arg, size: b.content.length, encoding: 'base64', content: base64Wrapped(b.content) })
    }
    if (method === 'POST' && obj === 'blobs' && !arg) {
      if (body.encoding !== 'utf-8' || typeof body.content !== 'string') return unprocessable('Invalid blob')
      return jsonRes(201, { sha: putBlob(store, Buffer.from(body.content, 'utf8')) })
    }
    if (method === 'POST' && obj === 'trees' && !arg) {
      if (store.objects.get(body.base_tree)?.type !== 'tree') return unprocessable('base_tree is not a valid tree')
      const flat = flatten(store, body.base_tree)
      for (const e of body.tree) {
        if (e.sha === null) {
          if (!flat.has(e.path)) return unprocessable(`path ${e.path} does not exist`)
          flat.delete(e.path)
        } else {
          if (store.objects.get(e.sha)?.type !== 'blob') return unprocessable(`tree.sha ${e.sha} is not a valid blob`)
          flat.set(e.path, { mode: e.mode, sha: e.sha })
        }
      }
      return jsonRes(201, { sha: buildTree(store, flat) })
    }
    if (method === 'POST' && obj === 'commits' && !arg) {
      if (store.objects.get(body.tree)?.type !== 'tree') return unprocessable('Tree SHA does not exist')
      if (!body.parents.every((s) => store.objects.get(s)?.type === 'commit')) return unprocessable('Parent SHA does not exist')
      const sha = putCommit(store, body)
      return jsonRes(201, { sha, html_url: `https://github.com/Otzaria/${name}/commit/${sha}` })
    }
    if (method === 'POST' && obj === 'refs' && !arg) {
      if (!body.ref.startsWith('refs/heads/')) return unprocessable('Reference name must start with refs/heads')
      const branch = body.ref.slice('refs/heads/'.length)
      if (store.refs.has(branch)) return unprocessable('Reference already exists')
      if (store.objects.get(body.sha)?.type !== 'commit') return unprocessable('Object does not exist')
      store.refs.set(branch, body.sha)
      return jsonRes(201, { ref: body.ref, object: { sha: body.sha, type: 'commit' } })
    }
    if (method === 'PATCH' && obj === 'refs' && p[0] === 'heads') {
      const branch = p.slice(1).join('/')
      const current = store.refs.get(branch)
      if (!current) return unprocessable('Reference does not exist')
      if (store.objects.get(body.sha)?.type !== 'commit') return unprocessable('Object does not exist')
      if (!body.force && !isAncestor(store, current, body.sha)) return unprocessable('Update is not a fast forward')
      store.refs.set(branch, body.sha)
      return jsonRes(200, { ref: `refs/heads/${branch}`, object: { sha: body.sha, type: 'commit' } })
    }
    return notFound()
  }

  function handleRepo(call, name, rest) {
    const store = stores.get(name)
    if (!store) return notFound()
    const { method, query, body } = call
    const [kind, ...more] = rest
    const tail = more.join('/')

    if (method === 'GET' && kind === 'contents') {
      const commit = resolveCommit(store, query.ref || repos.find((r) => r.name === name).default_branch)
      if (!commit) return jsonRes(404, { message: `No commit found for the ref ${query.ref}` })
      const data = contents(store, commit, tail)
      return data ? jsonRes(200, data) : notFound()
    }
    if (kind === 'git') return handleGit(call, name, store, more[0], more.slice(1))
    if (method === 'GET' && kind === 'compare') {
      const [baseName, headName] = tail.split('...')
      const b = store.refs.get(baseName)
      const h = store.refs.get(headName)
      if (!b || !h) return notFound()
      const inBase = reachable(store, b)
      const ahead = [...reachable(store, h)].filter((s) => !inBase.has(s)).length
      const beforeFiles = flatten(store, store.objects.get(b).tree)
      const afterFiles = flatten(store, store.objects.get(h).tree)
      const files = []
      for (const [p, e] of afterFiles) {
        const old = beforeFiles.get(p)
        if (!old) files.push({ filename: p, status: 'added', additions: lineCount(store.objects.get(e.sha).content), deletions: 0 })
        else if (old.sha !== e.sha) files.push({ filename: p, status: 'modified', additions: lineCount(store.objects.get(e.sha).content), deletions: lineCount(store.objects.get(old.sha).content) })
      }
      for (const [p, e] of beforeFiles) if (!afterFiles.has(p)) files.push({ filename: p, status: 'removed', additions: 0, deletions: lineCount(store.objects.get(e.sha).content) })
      return jsonRes(200, { ahead_by: ahead, behind_by: 0, files })
    }
    if (kind === 'pulls' && !tail) {
      if (method === 'GET') {
        const head = query.head?.replace(/^Otzaria:/, '')
        return jsonRes(200, pulls.filter((pr) => pr.repo === name && pr.state === (query.state || 'open') && (!head || pr.head === head)).slice(0, Number(query.per_page) || 30))
      }
      if (method === 'POST') {
        if (!store.refs.has(body.head) || !store.refs.has(body.base)) return unprocessable('Validation Failed')
        if (pulls.some((pr) => pr.repo === name && pr.head === body.head && pr.state === 'open')) return unprocessable(`A pull request already exists for Otzaria:${body.head}.`)
        const number = 100 + pulls.length
        const pr = { repo: name, number, head: body.head, base: body.base, state: 'open', html_url: `https://github.com/Otzaria/${name}/pull/${number}` }
        pulls.push(pr)
        return jsonRes(201, pr)
      }
    }
    return notFound()
  }

  async function fetchImpl(url, init = {}) {
    const u = new URL(url)
    const call = {
      method: init.method || 'GET',
      path: u.pathname,
      segs: u.pathname.split('/').slice(1).map(decodeURIComponent),
      query: Object.fromEntries(u.searchParams),
      body: init.body === undefined ? undefined : JSON.parse(init.body),
      headers: init.headers || {},
    }
    calls.push(call)
    if (u.origin !== 'https://api.github.com') throw new Error(`unexpected origin ${u.origin}`)
    for (const hook of before) hook(call)
    const fixed = routes.get(`${call.method} ${call.segs.join('/')}`)
    if (fixed !== undefined) {
      const out = typeof fixed === 'function' ? fixed(call) : fixed
      return out instanceof Response ? out : jsonRes(200, out)
    }
    const [a, b, c, ...rest] = call.segs
    if (call.method === 'GET' && a === 'orgs' && b === 'Otzaria' && c === 'repos') {
      const page = Number(call.query.page) || 1
      return jsonRes(200, repos.slice((page - 1) * 100, page * 100))
    }
    if (a === 'repos' && b === 'Otzaria') return handleRepo(call, c, rest)
    return notFound()
  }

  return {
    calls,
    pulls,
    before,
    fetch: fetchImpl,
    /** תשובה קבועה לנתיב (מפוענח, בלי "/" בהתחלה) */
    route(method, path, data) {
      routes.set(`${method} ${path}`, data)
    },
    /** יוצר/מעדכן ענף עם הקבצים (קומיט שורש, או קומיט מעל parent) */
    seed(name, files, { branch = 'main', parent = null, message = 'seed' } = {}) {
      const store = storeOf(name)
      const tree = buildTree(store, flatFromFiles(store, files))
      const sha = putCommit(store, { tree, parents: parent ? [parent] : [], message })
      store.refs.set(branch, sha)
      return sha
    },
    /** קומיט חדש על ענף קיים: עדכון/הוספה (מחרוזת) או מחיקה (null) — כמו דחיפה של מישהו אחר */
    push(name, branch, changes, message = 'someone else') {
      const store = stores.get(name)
      const head = store.refs.get(branch)
      const flat = flatten(store, store.objects.get(head).tree)
      for (const [p, v] of Object.entries(changes)) {
        if (v === null) flat.delete(p)
        else flat.set(p, { ...flatFromFiles(store, { [p]: v }).get(p), mode: flat.get(p)?.mode || '100644' })
      }
      const sha = putCommit(store, { tree: buildTree(store, flat), parents: [head], message })
      store.refs.set(branch, sha)
      return sha
    },
    head: (name, branch) => stores.get(name).refs.get(branch) || null,
    treeOf: (name, commitSha) => stores.get(name).objects.get(commitSha).tree,
    commitOf: (name, sha) => stores.get(name).objects.get(sha),
    /** הקבצים בענף: path → { mode, text } */
    files(name, branch) {
      const store = stores.get(name)
      const out = {}
      for (const [p, e] of flatten(store, store.objects.get(store.refs.get(branch)).tree)) out[p] = { mode: e.mode, text: store.objects.get(e.sha).content.toString('utf8') }
      return out
    },
    blobSha: (text) => sha1('blob ', Buffer.from(text, 'utf8')),
    /** הבקשות שאינן GET (כתיבות) */
    writes: () => calls.filter((c) => c.method !== 'GET'),
    callsTo: (repoName) => calls.filter((c) => c.segs[0] === 'repos' && c.segs[2] === repoName),
  }
}

// ===== הכנה =====

const SETTINGS = { privateRepoAllowlist: ['Priv-OK'] }
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52])

const PUB_FILES = {
  'README.md': 'line1\nline2\nline3\n',
  'src/a.js': 'const a = 1\nconst b = 2\n',
  'src/dup.txt': 'x\ny\nx\n',
  'docs/ספר.txt': 'שלום\n',
  'img/logo.png': PNG,
  'scripts/run.sh': { content: '#!/bin/sh\necho hi\n', mode: '100755' },
  'link.md': { symlink: 'README.md' },
}

let fake
let tools

beforeEach(async () => {
  fake = createFakeGithub()
  vi.stubGlobal('fetch', vi.fn(fake.fetch))
  vi.resetModules()
  tools = await import('./githubTools.js')
})

afterEach(() => {
  vi.unstubAllGlobals()
})

// ===== הגדרות הכלים =====

describe('githubToolDefinitions / parseToolInput', () => {
  it('JSON Schema תקין לכל כלי, בלי $schema, בשמות ובסדר של GITHUB_TOOL_NAMES', () => {
    const defs = tools.githubToolDefinitions()
    expect(defs.map((d) => d.name)).toEqual([...tools.GITHUB_TOOL_NAMES])
    expect(defs.map((d) => d.name)).toEqual([
      'github_list_repos',
      'github_get_tree',
      'github_read_file',
      'github_search_code',
      'github_list_issues',
      'github_get_issue',
      'github_list_branches',
      'github_list_commits',
      'github_commit_changes',
      'github_create_pull_request',
    ])
    for (const d of defs) {
      expect(typeof d.description).toBe('string')
      expect(d.description.length).toBeGreaterThan(10)
      expect(d.input_schema.type).toBe('object')
      expect(JSON.stringify(d.input_schema)).not.toContain('$schema')
      expect(JSON.parse(JSON.stringify(d))).toEqual(d)
    }
    const byName = Object.fromEntries(defs.map((d) => [d.name, d]))
    expect(byName.github_commit_changes.eager_input_streaming).toBe(true)
    expect(defs.filter((d) => 'eager_input_streaming' in d).map((d) => d.name)).toEqual(['github_commit_changes'])
    expect([...byName.github_commit_changes.input_schema.required].sort()).toEqual(['branch', 'changes', 'message', 'repo'])
    expect(byName.github_commit_changes.input_schema.properties.changes.items.properties.action.enum).toEqual(['create', 'update', 'delete'])
    expect([...byName.github_create_pull_request.input_schema.required].sort()).toEqual(['head', 'repo', 'title'])
    expect([...byName.github_read_file.input_schema.required].sort()).toEqual(['path', 'repo'])
    expect(byName.github_list_repos.input_schema.required ?? []).toEqual([])
    // הסדר והתוכן קבועים (חלק מקידומת המטמון)
    expect(tools.githubToolDefinitions()).toEqual(defs)
  })

  it('parseToolInput: כלי לא מוכר / קלט לא תקין → שגיאה עם הנתיב', () => {
    expect(tools.parseToolInput('github_nope', {})).toEqual({ ok: false, error: 'Unknown tool github_nope' })
    const r = tools.parseToolInput('github_read_file', { repo: 'pub', start_line: 0 })
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/^Invalid input: /)
    expect(r.error).toMatch(/path: /)
    expect(r.error).toMatch(/start_line: /)
    expect(tools.parseToolInput('github_read_file', { repo: 'pub', path: 'a' })).toEqual({ ok: true, data: { repo: 'pub', path: 'a' } })
  })
})

// ===== כלי קריאה =====

describe('runReadTool', () => {
  beforeEach(() => {
    fake.seed('pub', PUB_FILES)
    fake.seed('priv-ok', { 'notes.txt': 'allowed private\n' })
    fake.seed('priv-no', { 'secret.txt': 'TOP-SECRET-CONTENT\n', 'dir/inner.txt': 'TOP-SECRET-2\n' })
    fake.seed('old', { 'a.txt': 'archived\n' })
  })

  it('קלט לא תקין → isError, בלי שום בקשה', async () => {
    for (const [name, input] of [
      ['github_read_file', { repo: 'pub' }],
      ['github_read_file', { repo: 'pub', path: 'a', start_line: 0 }],
      ['github_read_file', { repo: 'pub', path: 'a', end_line: 1.5 }],
      ['github_search_code', { query: '' }],
      ['github_get_issue', { repo: 'pub', number: 0 }],
      ['github_list_issues', { repo: 'pub', type: 'discussion' }],
      ['github_nope', {}],
    ]) {
      const r = await tools.runReadTool(name, input, SETTINGS)
      expect(r.isError, name).toBe(true)
      expect(r.content).toMatch(/^(Invalid input|Unknown tool)/)
    }
    expect(fake.calls).toHaveLength(0)
  })

  it('github_list_repos: ציבוריים, פרטי מורשה, ארכיון ו-fork — בלי פרטי שלא ברשימה; סינון לפי query', async () => {
    const r = await tools.runReadTool('github_list_repos', {}, SETTINGS)
    expect(r.isError).toBe(false)
    expect(r.content.split('\n')).toEqual([
      'pub | JavaScript | default: main | pub repository',
      'web | JavaScript | default: master | The website',
      'priv-ok | JavaScript | default: main | private | priv-ok repository',
      'old | JavaScript | default: main | archived | old repository',
      'forked | - | default: main | fork | forked repository',
    ])
    expect(r.content).not.toContain('priv-no')
    expect((await tools.runReadTool('github_list_repos', { query: 'WEBSITE' }, SETTINGS)).content).toBe('web | JavaScript | default: master | The website')
    expect((await tools.runReadTool('github_list_repos', { query: 'priv-no' }, SETTINGS)).content).toBe('No matching repositories.')
  })

  it('github_read_file: קובץ שלם, טווח שורות, ענף ברירת המחדל ו-ref', async () => {
    const full = await tools.runReadTool('github_read_file', { repo: 'Otzaria/PUB', path: 'README.md' }, SETTINGS)
    expect(full).toEqual({ isError: false, content: 'pub/README.md@main — lines 1-4 of 4\nline1\nline2\nline3\n' })
    expect(fake.calls.at(-1).path).toBe('/repos/Otzaria/pub/contents/README.md')
    expect(fake.calls.at(-1).query).toEqual({ ref: 'main' })

    const range = await tools.runReadTool('github_read_file', { repo: 'pub', path: 'README.md', start_line: 2, end_line: 2 }, SETTINGS)
    expect(range.content).toBe('pub/README.md@main — lines 2-2 of 4\nline2\n… (file continues — read from start_line=3)')
    const clamped = await tools.runReadTool('github_read_file', { repo: 'pub', path: 'README.md', start_line: 3, end_line: 99 }, SETTINGS)
    expect(clamped.content).toBe('pub/README.md@main — lines 3-4 of 4\nline3\n')

    fake.seed('pub', { 'README.md': 'dev branch\n' }, { branch: 'dev' })
    const dev = await tools.runReadTool('github_read_file', { repo: 'pub', path: 'README.md', ref: 'dev' }, SETTINGS)
    expect(dev.content).toBe('pub/README.md@dev — lines 1-2 of 2\ndev branch\n')
    expect(fake.calls.at(-1).query).toEqual({ ref: 'dev' })
  })

  it('github_read_file: נתיב בעברית מקודד בכתובת', async () => {
    const r = await tools.runReadTool('github_read_file', { repo: 'pub', path: 'docs/ספר.txt' }, SETTINGS)
    expect(r.content).toBe('pub/docs/ספר.txt@main — lines 1-2 of 2\nשלום\n')
    expect(fake.calls.at(-1).path).toBe(`/repos/Otzaria/pub/contents/docs/${encodeURIComponent('ספר.txt')}`)
  })

  it('github_read_file: תקרת 200K תווים — חיתוך בגבול שורה והפניה להמשך', async () => {
    const line = 'x'.repeat(100)
    fake.seed('pub', { 'big.txt': Array.from({ length: 3000 }, () => line).join('\n') }, { branch: 'big' })
    const r = await tools.runReadTool('github_read_file', { repo: 'pub', path: 'big.txt', ref: 'big' }, SETTINGS)
    const [header, ...rest] = r.content.split('\n')
    // כל שורה 101 תווים עם ירידת השורה: 1980 × 101 = 199,980 ≤ 200,000 < 1981 × 101
    expect(header).toBe('pub/big.txt@big — lines 1-1980 of 3000')
    expect(rest.at(-1)).toBe('… (file continues — read from start_line=1981)')
    expect(rest.slice(0, -1)).toHaveLength(1980)
    expect(r.content.length).toBeLessThan(200_000 + 200)

    const next = await tools.runReadTool('github_read_file', { repo: 'pub', path: 'big.txt', ref: 'big', start_line: 1981 }, SETTINGS)
    expect(next.content.split('\n')[0]).toBe('pub/big.txt@big — lines 1981-3000 of 3000')
    expect(next.content).not.toContain('file continues')
  })

  it('github_read_file: שורה אחת ארוכה מהתקרה (קובץ מכווץ) — מוחזרת תחילתה, וההמשך מהשורה הבאה', async () => {
    fake.seed('pub', { 'min.js': `${'m'.repeat(250_000)}\ntail` }, { branch: 'min' })
    const r = await tools.runReadTool('github_read_file', { repo: 'pub', path: 'min.js', ref: 'min' }, SETTINGS)
    expect(r.isError).toBe(false)
    const [header, body, more] = r.content.split('\n')
    expect(header).toBe('pub/min.js@min — line 1 of 2 (first 200000 of 250000 characters; the line is too long to show in full)')
    expect(body).toBe('m'.repeat(200_000))
    expect(more).toBe('… (file continues — read from start_line=2)')
    expect((await tools.runReadTool('github_read_file', { repo: 'pub', path: 'min.js', ref: 'min', start_line: 2 }, SETTINGS)).content).toBe('pub/min.js@min — lines 2-2 of 2\ntail')
    // שורה ארוכה שאינה הראשונה בטווח — הטווח נעצר לפניה, וההמשך מתחיל בה
    fake.seed('pub', { 'mid.js': `a\n${'m'.repeat(250_000)}` }, { branch: 'mid' })
    const mid = await tools.runReadTool('github_read_file', { repo: 'pub', path: 'mid.js', ref: 'mid' }, SETTINGS)
    expect(mid.content).toBe('pub/mid.js@mid — lines 1-1 of 2\na\n… (file continues — read from start_line=2)')
    const last = await tools.runReadTool('github_read_file', { repo: 'pub', path: 'mid.js', ref: 'mid', start_line: 2 }, SETTINGS)
    expect(last.content.split('\n')[0]).toBe('pub/mid.js@mid — line 2 of 2 (first 200000 of 250000 characters; the line is too long to show in full)')
    expect(last.content).not.toContain('file continues')
  })

  it('github_read_file: קובץ בינארי — הודעה בלי התוכן', async () => {
    const r = await tools.runReadTool('github_read_file', { repo: 'pub', path: 'img/logo.png' }, SETTINGS)
    expect(r).toEqual({ isError: false, content: `img/logo.png is a binary file (${PNG.length} bytes) and cannot be shown as text.` })
  })

  it('github_read_file: מעל 1MB — דרך git/blobs', async () => {
    const text = `first\n${'y'.repeat(1_200_000)}\nlast`
    fake.seed('pub', { 'huge.txt': text }, { branch: 'huge' })
    const r = await tools.runReadTool('github_read_file', { repo: 'pub', path: 'huge.txt', ref: 'huge', end_line: 1 }, SETTINGS)
    expect(r.content).toBe('pub/huge.txt@huge — lines 1-1 of 3\nfirst\n… (file continues — read from start_line=2)')
    expect(fake.calls.at(-1).path).toBe(`/repos/Otzaria/pub/git/blobs/${fake.blobSha(text)}`)
  })

  it('github_read_file: תיקייה / קובץ חסר → isError', async () => {
    expect(await tools.runReadTool('github_read_file', { repo: 'pub', path: 'src' }, SETTINGS)).toEqual({ isError: true, content: '"src" is a directory — use github_get_tree' })
    const missing = await tools.runReadTool('github_read_file', { repo: 'pub', path: 'nope.txt' }, SETTINGS)
    expect(missing).toEqual({ isError: true, content: 'GitHub GET /repos/Otzaria/pub/contents/nope.txt → 404: Not Found' })
  })

  it('מאגר פרטי שלא ברשימת ההיתר — שגיאה, ובלי שום בקשה למאגר', async () => {
    for (const [name, input] of [
      ['github_read_file', { repo: 'priv-no', path: 'secret.txt' }],
      ['github_get_tree', { repo: 'priv-no' }],
      ['github_list_branches', { repo: 'priv-no' }],
      ['github_list_commits', { repo: 'priv-no' }],
      ['github_get_issue', { repo: 'priv-no', number: 1 }],
      ['github_list_issues', { repo: 'priv-no' }],
      ['github_search_code', { query: 'secret', repo: 'priv-no' }],
    ]) {
      const r = await tools.runReadTool(name, input, SETTINGS)
      expect(r.isError, name).toBe(true)
      expect(r.content).toBe('Repository "priv-no" is private and not enabled for the AI. An administrator can enable it in the AI admin screen.')
    }
    expect(fake.callsTo('priv-no')).toHaveLength(0)
    expect(fake.calls.filter((c) => c.segs[0] === 'search')).toHaveLength(0)
    // מאגר פרטי מורשה — נקרא כרגיל
    expect((await tools.runReadTool('github_read_file', { repo: 'priv-ok', path: 'notes.txt' }, SETTINGS)).content).toBe('priv-ok/notes.txt@main — lines 1-2 of 2\nallowed private\n')
    // מאגר בארכיון — קריאה מותרת
    expect((await tools.runReadTool('github_read_file', { repo: 'old', path: 'a.txt' }, SETTINGS)).isError).toBe(false)
  })

  it('מעבר תיקיות (..) בנתיב של כלי קריאה — נדחה לפני כל בקשה (אחרת URL מנרמל אותו למאגר פרטי לא מורשה)', async () => {
    for (const [name, input] of [
      ['github_read_file', { repo: 'pub', path: '../../priv-no/contents/secret.txt' }],
      ['github_read_file', { repo: 'pub', path: 'src/../../../priv-no/contents/secret.txt' }],
      ['github_read_file', { repo: 'pub', path: './README.md' }],
      ['github_read_file', { repo: 'pub', path: '.git/config' }],
      ['github_read_file', { repo: 'pub', path: '' }],
      ['github_get_tree', { repo: 'pub', path: '../../priv-no/contents/dir', recursive: false }],
      ['github_get_tree', { repo: 'pub', path: '..', recursive: true }],
      ['github_list_commits', { repo: 'pub', path: '../x' }],
    ]) {
      const r = await tools.runReadTool(name, input, SETTINGS)
      expect(r, JSON.stringify(input)).toEqual({ isError: true, content: `Invalid path "${input.path}" — use a path relative to the repository root, without "." or ".." segments` })
    }
    expect(fake.calls).toHaveLength(0)
  })

  it('מעבר תיקיות שעוקף את בדיקת הכלי (ref ב-get_tree, %2e%2e) — נחסם גם ב-gh() ואף פעם לא מגיע למאגר אחר', async () => {
    for (const [name, input] of [
      ['github_get_tree', { repo: 'pub', ref: '..', recursive: true }],
      ['github_read_file', { repo: 'pub', path: '%2e%2e/%2e%2e/priv-no/contents/secret.txt' }],
    ]) {
      const r = await tools.runReadTool(name, input, SETTINGS)
      expect(r.isError, JSON.stringify(input)).toBe(true)
      expect(r.content).not.toContain('TOP-SECRET')
    }
    expect(fake.callsTo('priv-no')).toHaveLength(0)
    expect(fake.calls.filter((c) => c.segs.includes('..'))).toHaveLength(0)
  })

  it('נתיב עם "/" בקצוות — מנורמל', async () => {
    expect((await tools.runReadTool('github_read_file', { repo: 'pub', path: '/README.md' }, SETTINGS)).content).toBe('pub/README.md@main — lines 1-4 of 4\nline1\nline2\nline3\n')
    fake.route('GET', 'repos/Otzaria/pub/commits', [])
    await tools.runReadTool('github_list_commits', { repo: 'pub', path: '/' }, SETTINGS)
    expect(fake.calls.at(-1).query).toEqual({ sha: 'main', per_page: '20' })
  })

  it('github_get_tree: רקורסיבי עם גדלים וסינון לפי תיקייה; לא רקורסיבי דרך contents', async () => {
    const all = await tools.runReadTool('github_get_tree', { repo: 'pub' }, SETTINGS)
    expect(all.content.split('\n')[0]).toBe('pub@main')
    expect(all.content).toContain('file README.md (18 B)')
    expect(all.content).toContain('dir  src')
    expect(fake.calls.at(-1).path).toBe('/repos/Otzaria/pub/git/trees/main')
    expect(fake.calls.at(-1).query).toEqual({ recursive: '1' })

    const sub = await tools.runReadTool('github_get_tree', { repo: 'pub', path: '/src/' }, SETTINGS)
    expect(sub.content).toBe('pub@main\ndir  src\nfile src/a.js (24 B)\nfile src/dup.txt (6 B)')

    const flat = await tools.runReadTool('github_get_tree', { repo: 'pub', path: 'src', recursive: false }, SETTINGS)
    expect(flat.content).toBe('file src/a.js (24 B)\nfile src/dup.txt (6 B)')
    expect(fake.calls.at(-1).path).toBe('/repos/Otzaria/pub/contents/src')
  })

  it('github_search_code: רק תוצאות ממאגרים מורשים — לעולם לא מפרטי שלא ברשימה', async () => {
    fake.route('GET', 'search/code', {
      total_count: 4,
      items: [
        searchItem('pub', 'src/a.js', 'const   a\n = 1'),
        searchItem('priv-no', 'secret.txt', 'TOP-SECRET-CONTENT'),
        searchItem('priv-ok', 'notes.txt', 'allowed private'),
        searchItem('unknown-repo', 'x.txt', 'not listed'),
      ],
    })
    const r = await tools.runReadTool('github_search_code', { query: 'const a' }, SETTINGS)
    expect(r).toEqual({ isError: false, content: 'pub/src/a.js\n    const a = 1\npriv-ok/notes.txt\n    allowed private' })
    const search = fake.calls.find((c) => c.segs[0] === 'search')
    expect(search.query).toEqual({ q: 'const a org:Otzaria', per_page: '30' })
    expect(search.headers.Accept).toBe('application/vnd.github.text-match+json')

    await tools.runReadTool('github_search_code', { query: 'x', repo: 'PUB' }, SETTINGS)
    expect(fake.calls.at(-1).query.q).toBe('x repo:Otzaria/pub')

    fake.route('GET', 'search/code', { items: [searchItem('priv-no', 'secret.txt', 'TOP-SECRET-CONTENT')] })
    expect(await tools.runReadTool('github_search_code', { query: 'secret' }, SETTINGS)).toEqual({ isError: false, content: 'No results.' })
  })

  it('github_search_code: מגדירי היקף מהמודל מוסרים; מאגר בשם זהה בארגון אחר ומאגר אחר בחיפוש ממוקד — מסוננים', async () => {
    fake.route('GET', 'search/code', {
      items: [
        searchItem('pub', 'src/a.js', 'ok'),
        searchItem('pub', 'evil.js', 'IMPOSTOR', 'someone-else'),
        searchItem('priv-ok', 'notes.txt', 'other allowed repo'),
        searchItem('priv-no', 'secret.txt', 'TOP-SECRET-CONTENT'),
      ],
    })
    const r = await tools.runReadTool('github_search_code', { query: 'foo repo:Otzaria/priv-no -user:x ORG:other owner:"a b" is:private bar', repo: 'pub' }, SETTINGS)
    expect(r).toEqual({ isError: false, content: 'pub/src/a.js\n    ok' })
    expect(fake.calls.at(-1).query.q).toBe('foo bar repo:Otzaria/pub')

    const all = await tools.runReadTool('github_search_code', { query: 'x repo:Otzaria/priv-no' }, SETTINGS)
    expect(all.content).toBe('pub/src/a.js\n    ok\npriv-ok/notes.txt\n    other allowed repo')
    expect(fake.calls.at(-1).query.q).toBe('x org:Otzaria')

    const before = fake.calls.length
    const empty = await tools.runReadTool('github_search_code', { query: 'repo:Otzaria/priv-no' }, SETTINGS)
    expect(empty.isError).toBe(true)
    expect(empty.content).toMatch(/no search terms/)
    expect(fake.calls.slice(before).filter((c) => c.segs[0] === 'search')).toHaveLength(0)
  })

  it('github_list_issues: רק issues מהמאגר שנבחר — גם כשהחיפוש מחזיר ממאגר פרטי אחר; מגדירי היקף מוסרים', async () => {
    fake.route('GET', 'search/issues', {
      items: [
        issueItem('pub', 1, 'mine'),
        issueItem('priv-no', 2, 'TOP-SECRET issue'),
        issueItem('priv-ok', 3, 'other repo'),
        issueItem('pub', 4, 'IMPOSTOR', 'someone-else'),
        { ...issueItem('pub', 5, 'no url'), repository_url: undefined },
        issueItem('PUB', 6, 'case-insensitive url'),
      ],
    })
    const r = await tools.runReadTool('github_list_issues', { repo: 'pub', query: 'crash repo:Otzaria/priv-no org:Otzaria is:private' }, SETTINGS)
    expect(r.content).toBe('#1 [open] mine — dev, updated 2026-12-20 (bug)\n#6 [open] case-insensitive url — dev, updated 2026-12-20 (bug)')
    expect(fake.calls.at(-1).query.q).toBe('repo:Otzaria/pub is:issue is:open crash')
    fake.route('GET', 'search/issues', { items: [issueItem('priv-no', 2, 'TOP-SECRET issue')] })
    expect((await tools.runReadTool('github_list_issues', { repo: 'pub' }, SETTINGS)).content).toBe('No results.')
  })

  it('github_list_issues: שאילתת החיפוש', async () => {
    fake.route('GET', 'search/issues', (call) => ({
      items: [issueItem('pub', 7, `q=${call.query.q}`)],
    }))
    const r = await tools.runReadTool('github_list_issues', { repo: 'pub', type: 'pr', state: 'all', query: 'label:bug' }, SETTINGS)
    expect(r.content).toBe('#7 [open] q=repo:Otzaria/pub is:pr label:bug — dev, updated 2026-12-20 (bug)')
    await tools.runReadTool('github_list_issues', { repo: 'pub' }, SETTINGS)
    expect(fake.calls.at(-1).query).toEqual({ q: 'repo:Otzaria/pub is:issue is:open', per_page: '30', sort: 'updated' })
    fake.route('GET', 'search/issues', { items: [] })
    expect((await tools.runReadTool('github_list_issues', { repo: 'pub' }, SETTINGS)).content).toBe('No results.')
  })

  it('github_get_issue: issue עם תגובות; גוף ותגובות נחתכים', async () => {
    fake.route('GET', 'repos/Otzaria/pub/issues/3', { number: 3, title: 'Bug', state: 'open', user: { login: 'a' }, created_at: '2026-12-01T00:00:00Z', labels: [], body: 'b'.repeat(9000) })
    fake.route('GET', 'repos/Otzaria/pub/issues/3/comments', [{ user: { login: 'c1' }, created_at: '2026-12-02T00:00:00Z', body: 'c'.repeat(3500) }])
    const r = await tools.runReadTool('github_get_issue', { repo: 'pub', number: 3 }, SETTINGS)
    expect(r.isError).toBe(false)
    expect(r.content).toContain('Issue #3: Bug\nstate: open | author: a | created 2026-12-01\n')
    expect(r.content).toContain(`${'b'.repeat(8000)}\n… (truncated)`)
    expect(r.content).not.toContain('b'.repeat(8001))
    expect(r.content).toContain(`— c1 (2026-12-02):\n${'c'.repeat(3000)}\n… (truncated)`)
    expect(fake.calls.some((c) => c.segs.includes('pulls'))).toBe(false)
  })

  it('github_get_issue: PR — קבצים עם patch בתקציב של 30K (4K לקובץ); אחרי התקציב רק שמות', async () => {
    fake.route('GET', 'repos/Otzaria/pub/issues/9', { number: 9, title: 'PR', state: 'open', user: { login: 'a' }, created_at: '2026-12-01T00:00:00Z', labels: [{ name: 'x' }], body: '', pull_request: {} })
    fake.route('GET', 'repos/Otzaria/pub/issues/9/comments', [])
    fake.route('GET', 'repos/Otzaria/pub/pulls/9', { head: { ref: 'ai/x' }, base: { ref: 'main' }, merged: false, additions: 10, deletions: 2, changed_files: 10 })
    fake.route('GET', 'repos/Otzaria/pub/pulls/9/files', Array.from({ length: 10 }, (_, i) => ({ filename: `f${i}.txt`, status: 'modified', additions: 1, deletions: 1, patch: String(i).repeat(5000) })))
    const r = await tools.runReadTool('github_get_issue', { repo: 'pub', number: 9 }, SETTINGS)
    expect(r.content).toContain('Pull request #9: PR\nstate: open | author: a | created 2026-12-01 | labels: x\n\n(no description)')
    expect(r.content).toContain('head: ai/x → base: main | merged: false | +10 -2 in 10 files')
    for (let i = 0; i < 10; i++) expect(r.content).toContain(`--- f${i}.txt (modified, +1 -1)`)
    // 7 קבצים × (4000 + סימון החיתוך) → נשארו 1,902 לשמיני; התשיעי והעשירי — בלי patch
    for (let i = 0; i < 7; i++) expect(r.content).toContain(`${String(i).repeat(4000)}\n… (truncated)`)
    expect(r.content).toContain(`--- f7.txt (modified, +1 -1)\n${'7'.repeat(1902)}\n… (truncated)\n\n--- f8.txt`)
    expect(r.content).toContain('--- f8.txt (modified, +1 -1)\n\n--- f9.txt (modified, +1 -1)')
    expect(r.content).not.toContain('8888')
    expect(r.content).not.toContain('9999')
    const patchChars = [...r.content].filter((ch) => /[0-9]/.test(ch)).length
    expect(patchChars).toBeLessThan(31_000)
  })

  it('github_list_branches / github_list_commits', async () => {
    fake.route('GET', 'repos/Otzaria/pub/branches', [{ name: 'main', protected: true }, { name: 'ai/x', protected: false }])
    expect((await tools.runReadTool('github_list_branches', { repo: 'pub' }, SETTINGS)).content).toBe('default: main\nmain (protected)\nai/x')
    fake.route('GET', 'repos/Otzaria/pub/commits', [{ sha: 'abcdef1234567', commit: { author: { name: 'Dev', date: '2026-12-20T00:00:00Z' }, message: 'First line\n\nbody' } }])
    expect((await tools.runReadTool('github_list_commits', { repo: 'pub', path: 'src/a.js' }, SETTINGS)).content).toBe('abcdef1 2026-12-20 Dev: First line')
    expect(fake.calls.at(-1).query).toEqual({ sha: 'main', per_page: '20', path: 'src/a.js' })
  })

  it('שגיאה שאינה GithubError (רשת) → "GitHub request failed"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed') }))
    expect(await tools.runReadTool('github_list_repos', {}, SETTINGS)).toEqual({ isError: true, content: 'GitHub request failed: fetch failed' })
  })
})

function searchItem(repoName, path, fragment, owner = 'Otzaria') {
  return {
    path,
    repository: { name: repoName, full_name: `${owner}/${repoName}`, owner: { login: owner }, private: repoName.startsWith('priv') },
    text_matches: [{ fragment }],
  }
}

function issueItem(repoName, number, title, owner = 'Otzaria') {
  return {
    number,
    state: 'open',
    title,
    repository_url: `https://api.github.com/repos/${owner}/${repoName}`,
    user: { login: 'dev' },
    updated_at: '2026-12-20T10:00:00Z',
    labels: [{ name: 'bug' }],
  }
}
