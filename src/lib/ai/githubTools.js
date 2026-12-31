/**
 * כלי הגיטהאב שהמודל מקבל: הגדרות (JSON Schema מתוך zod), הרצת כלי קריאה, הכנת הצעת כתיבה (תצוגה מקדימה
 * לכרטיס האישור) וביצוע כתיבה שאושרה.
 *
 * תוצאות הכלים חוזרות למודל, ולכן הן באנגלית ותמציתיות. הודעות למשתמש — בממשק, בעברית.
 * כתיבה לעולם לא בכוח (force): ענף שהתקדם בינתיים — הביצוע נכשל, והמודל מקבל הודעה ברורה.
 */
import { z } from 'zod'
import { gh, GithubError, listOrgRepos, accessibleRepos, resolveRepo, repoPath, encodePath } from './githubApi.js'
import { validateChanges, applyEdits, unifiedDiff, isSafeBranchName, isDefaultBranchRef, isExplicitRef, isSafeRepoPath, AI_TRAILER, GITHUB_ORG } from './githubEdits.js'

const MAX_FILE_CHARS = 200_000
const MAX_TREE_ENTRIES = 600

// ===== סכמות =====

const repo = z.string().describe(`Repository name in the ${GITHUB_ORG} organization, e.g. "otzaria"`)
const ref = z.string().optional().describe('Branch, tag or commit SHA (default: the repository default branch)')

const SCHEMAS = {
  github_list_repos: z.object({ query: z.string().optional().describe('Filter by name or description') }),
  github_get_tree: z.object({
    repo,
    path: z.string().optional().describe('Directory to list (default: repository root)'),
    ref,
    recursive: z.boolean().optional().describe('List all files under the path (default true)'),
  }),
  github_read_file: z.object({
    repo,
    path: z.string().describe('File path in the repository'),
    ref,
    start_line: z.number().int().min(1).optional(),
    end_line: z.number().int().min(1).optional(),
  }),
  github_search_code: z.object({
    query: z.string().min(1).describe('GitHub code search terms, e.g. "searchBooks language:dart"'),
    repo: z.string().optional().describe('Limit to one repository'),
  }),
  github_list_issues: z.object({
    repo,
    type: z.enum(['issue', 'pr']).optional().describe('issue (default) or pr'),
    state: z.enum(['open', 'closed', 'all']).optional(),
    query: z.string().optional().describe('Extra search terms'),
  }),
  github_get_issue: z.object({ repo, number: z.number().int().min(1) }),
  github_list_branches: z.object({ repo }),
  github_list_commits: z.object({ repo, ref, path: z.string().optional() }),
  github_commit_changes: z.object({
    repo,
    branch: z.string().describe('Work branch to commit to (e.g. "ai/short-description"); created from base_branch if it does not exist. Committing directly to the repository default branch is NOT allowed — it is rejected; open a pull request instead.'),
    base_branch: z.string().optional().describe('Base for a new branch (default: the repository default branch)'),
    message: z.string().min(1).describe('Commit message'),
    changes: z
      .array(
        z.object({
          path: z.string(),
          action: z.enum(['create', 'update', 'delete']),
          content: z.string().optional().describe('Full file content (create, or full rewrite on update)'),
          edits: z
            .array(z.object({ old_text: z.string(), new_text: z.string() }))
            .optional()
            .describe('For update: exact text replacements; each old_text must appear exactly once in the file'),
        })
      )
      .min(1),
  }),
  github_create_pull_request: z.object({
    repo,
    head: z.string().describe('The branch with the changes'),
    base: z.string().optional().describe('Target branch (default: the repository default branch)'),
    title: z.string().min(1),
    body: z.string().optional().describe('Pull request description (Markdown)'),
    draft: z.boolean().optional(),
  }),
}

const DESCRIPTIONS = {
  github_list_repos: `List the ${GITHUB_ORG} repositories you can access (name, language, default branch, description).`,
  github_get_tree: 'List files and directories in a repository (recursive by default, truncated for very large trees).',
  github_read_file: 'Read a text file from a repository. Long files are returned in line ranges; use start_line/end_line to read more.',
  github_search_code: `Search code across the ${GITHUB_ORG} repositories you can access (GitHub code search; the default branch only).`,
  github_list_issues: 'List or search issues or pull requests in a repository.',
  github_get_issue: 'Get an issue or pull request with its comments (and for a PR, the changed files and patches).',
  github_list_branches: 'List branches of a repository.',
  github_list_commits: 'Recent commits of a branch, optionally for one path.',
  github_commit_changes:
    'Create one commit with file changes on a work branch (creating the branch if needed). Never the default branch — direct commits to it are rejected; open a pull request from the work branch instead. A person must approve it in the chat before it runs; the result says whether it was approved.',
  github_create_pull_request: 'Open a pull request. A person must approve it in the chat before it runs; the result says whether it was approved.',
}

const toSchema = (s) => {
  const { $schema, ...rest } = z.toJSONSchema(s, { io: 'input' })
  return rest
}

/** הגדרות הכלים ל-API (סדר קבוע — חלק מקידומת המטמון) */
export function githubToolDefinitions() {
  return Object.keys(SCHEMAS).map((name) => ({
    name,
    description: DESCRIPTIONS[name],
    input_schema: toSchema(SCHEMAS[name]),
    // קלט גדול (תוכן קבצים) מוזרם תוך כדי כתיבה; הבדיקה — בצד שלנו (parseToolInput)
    ...(name === 'github_commit_changes' ? { eager_input_streaming: true } : {}),
  }))
}

export const GITHUB_TOOL_NAMES = new Set(Object.keys(SCHEMAS))

/**
 * בדיקת קלט כלי מול הסכמה.
 * @returns {{ ok: true, data: any } | { ok: false, error: string }}
 */
export function parseToolInput(name, input) {
  const schema = SCHEMAS[name]
  if (!schema) return { ok: false, error: `Unknown tool ${name}` }
  const r = schema.safeParse(input)
  if (r.success) return { ok: true, data: r.data }
  return { ok: false, error: `Invalid input: ${r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')}` }
}

// ===== כלי קריאה =====

function decodeContent(file) {
  const buf = Buffer.from(String(file.content || '').replace(/\s/g, ''), 'base64')
  if (buf.includes(0)) return null
  return buf.toString('utf8')
}

async function readFileText(repoName, path, refName) {
  const meta = await gh(`${repoPath(repoName)}/contents/${encodePath(path)}${refName ? `?ref=${encodeURIComponent(refName)}` : ''}`)
  if (Array.isArray(meta)) throw new GithubError(`"${path}" is a directory — use github_get_tree`, 400)
  if (meta.type !== 'file') throw new GithubError(`"${path}" is not a regular file (${meta.type})`, 400)
  if (meta.content && meta.encoding === 'base64') return { text: decodeContent(meta), sha: meta.sha, size: meta.size }
  // מעל 1MB — דרך ה-blob
  const blob = await gh(`${repoPath(repoName)}/git/blobs/${meta.sha}`)
  return { text: decodeContent(blob), sha: meta.sha, size: meta.size }
}

/**
 * נתיב מהמודל בכלי קריאה, אחרי הסרת "/" בקצוות. "" (שורש המאגר) — רק כש-allowRoot.
 * נתיב עם ".." / "." / .git — שגיאה: מעבר תיקיות בכתובת ה-API מגיע למאגר אחר (גם פרטי ולא מורשה).
 */
function readPath(input, { allowRoot = false } = {}) {
  const p = String(input ?? '').replace(/^\/+|\/+$/g, '')
  if (!p && allowRoot) return ''
  if (!isSafeRepoPath(p)) throw new GithubError(`Invalid path "${input}" — use a path relative to the repository root, without "." or ".." segments`, 400)
  return p
}

/**
 * מסיר מחיפוש של המודל מגדירי היקף (repo:/org:/user:/owner:, is:private/public) — ההיקף נקבע כאן בלבד.
 * מגדירי repo: מצטרפים ב-OR, כך ש-"repo:Otzaria/<פרטי>" היה מרחיב את החיפוש למאגר לא מורשה.
 */
function stripScopeQualifiers(query) {
  return String(query || '')
    .replace(/(^|\s)-?(?:repo|org|user|owner):(?:"[^"]*"|\S*)/gi, ' ')
    .replace(/(^|\s)-?is:(?:private|public|internal)(?=\s|$)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const READ_TOOLS = {
  async github_list_repos({ query }, settings) {
    const repos = await accessibleRepos(settings)
    const q = (query || '').toLowerCase()
    const list = repos.filter((r) => !q || r.name.toLowerCase().includes(q) || (r.description || '').toLowerCase().includes(q))
    if (!list.length) return 'No matching repositories.'
    return list
      .map((r) => `${r.name} | ${r.language || '-'} | default: ${r.defaultBranch}${r.private ? ' | private' : ''}${r.archived ? ' | archived' : ''}${r.fork ? ' | fork' : ''}${r.description ? ` | ${r.description}` : ''}`)
      .join('\n')
  },

  async github_get_tree({ repo: repoName, path = '', ref: refName, recursive = true }, settings) {
    const prefix = readPath(path, { allowRoot: true })
    const r = await resolveRepo(repoName, settings)
    const branch = refName || r.defaultBranch
    if (!recursive) {
      const items = await gh(`${repoPath(r.name)}/contents/${encodePath(prefix)}?ref=${encodeURIComponent(branch)}`)
      if (!Array.isArray(items)) return `"${prefix}" is a file.`
      return items.map((i) => `${i.type === 'dir' ? 'dir ' : 'file'} ${i.path}${i.type === 'file' ? ` (${i.size} B)` : ''}`).join('\n') || '(empty)'
    }
    const tree = await gh(`${repoPath(r.name)}/git/trees/${encodeURIComponent(branch)}?recursive=1`)
    const entries = (tree.tree || []).filter((e) => !prefix || e.path === prefix || e.path.startsWith(`${prefix}/`))
    const shown = entries.slice(0, MAX_TREE_ENTRIES)
    const lines = shown.map((e) => `${e.type === 'tree' ? 'dir ' : 'file'} ${e.path}${e.type === 'blob' && e.size != null ? ` (${e.size} B)` : ''}`)
    if (entries.length > shown.length || tree.truncated) lines.push(`… ${entries.length - shown.length}+ more entries not shown — list a subdirectory with "path".`)
    return `${r.name}@${branch}\n${lines.join('\n') || '(no entries)'}`
  },

  async github_read_file({ repo: repoName, path: rawPath, ref: refName, start_line, end_line }, settings) {
    const path = readPath(rawPath)
    const r = await resolveRepo(repoName, settings)
    const { text, size } = await readFileText(r.name, path, refName || r.defaultBranch)
    if (text == null) return `${path} is a binary file (${size} bytes) and cannot be shown as text.`
    const lines = text.split('\n')
    const from = Math.max(1, start_line || 1)
    let to = Math.min(lines.length, end_line || lines.length)
    // חיתוך לגודל סביר
    let chars = 0
    for (let i = from - 1; i < to; i++) {
      chars += lines[i].length + 1
      if (chars > MAX_FILE_CHARS) {
        if (i === from - 1) {
          // השורה הראשונה לבדה ארוכה מהתקרה (קובץ מכווץ) — בלי זה התשובה ריקה ו"המשך" מפנה לאותה שורה שוב ושוב
          const more = from < lines.length ? `\n… (file continues — read from start_line=${from + 1})` : ''
          return `${r.name}/${path}@${refName || r.defaultBranch} — line ${from} of ${lines.length} (first ${MAX_FILE_CHARS} of ${lines[i].length} characters; the line is too long to show in full)\n${lines[i].slice(0, MAX_FILE_CHARS)}${more}`
        }
        to = i
        break
      }
    }
    const header = `${r.name}/${path}@${refName || r.defaultBranch} — lines ${from}-${to} of ${lines.length}`
    const body = lines.slice(from - 1, to).join('\n')
    const more = to < lines.length ? `\n… (file continues — read from start_line=${to + 1})` : ''
    return `${header}\n${body}${more}`
  },

  async github_search_code({ query, repo: repoName }, settings) {
    const terms = stripScopeQualifiers(query)
    if (!terms) throw new GithubError('The query has no search terms — the organization/repository scope is set automatically (use the "repo" parameter to limit to one repository)', 400)
    const only = repoName ? (await resolveRepo(repoName, settings)).name : null
    const scope = only ? `repo:${GITHUB_ORG}/${only}` : `org:${GITHUB_ORG}`
    const res = await gh(`/search/code?q=${encodeURIComponent(`${terms} ${scope}`)}&per_page=30`, { accept: 'application/vnd.github.text-match+json' })
    const allowed = new Set((await accessibleRepos(settings)).map((r) => r.name))
    // רק מאגרים של הארגון שמותרים (ובחיפוש במאגר אחד — רק הוא), לפי השם המלא — לא שם זהה בארגון אחר
    const items = (res.items || []).filter((i) => {
      const name = i.repository?.name
      return allowed.has(name) && (!only || name === only) && String(i.repository?.full_name || '').toLowerCase() === `${GITHUB_ORG}/${name}`.toLowerCase()
    })
    if (!items.length) return 'No results.'
    return items
      .map((i) => {
        const frag = (i.text_matches || []).map((m) => m.fragment.replace(/\s+/g, ' ').slice(0, 200)).slice(0, 2).join(' … ')
        return `${i.repository.name}/${i.path}${frag ? `\n    ${frag}` : ''}`
      })
      .join('\n')
  },

  async github_list_issues({ repo: repoName, type = 'issue', state = 'open', query = '' }, settings) {
    const r = await resolveRepo(repoName, settings)
    const q = [`repo:${GITHUB_ORG}/${r.name}`, type === 'pr' ? 'is:pr' : 'is:issue', state === 'all' ? '' : `is:${state}`, stripScopeQualifiers(query)].filter(Boolean).join(' ')
    const res = await gh(`/search/issues?q=${encodeURIComponent(q)}&per_page=30&sort=updated`)
    // רק תוצאות מהמאגר עצמו, גם אם מגדיר היקף כלשהו חמק מהניקוי
    const repoUrl = `https://api.github.com${repoPath(r.name)}`.toLowerCase()
    const items = (res.items || []).filter((i) => String(i.repository_url || '').toLowerCase() === repoUrl)
    if (!items.length) return 'No results.'
    return items.map((i) => `#${i.number} [${i.state}] ${i.title} — ${i.user?.login || '?'}, updated ${String(i.updated_at).slice(0, 10)}${i.labels?.length ? ` (${i.labels.map((l) => l.name).join(', ')})` : ''}`).join('\n')
  },

  async github_get_issue({ repo: repoName, number }, settings) {
    const r = await resolveRepo(repoName, settings)
    const issue = await gh(`${repoPath(r.name)}/issues/${number}`)
    const comments = await gh(`${repoPath(r.name)}/issues/${number}/comments?per_page=30`)
    const parts = [
      `${issue.pull_request ? 'Pull request' : 'Issue'} #${issue.number}: ${issue.title}`,
      `state: ${issue.state} | author: ${issue.user?.login} | created ${String(issue.created_at).slice(0, 10)}${issue.labels?.length ? ` | labels: ${issue.labels.map((l) => l.name).join(', ')}` : ''}`,
      '',
      clip(issue.body || '(no description)', 8000),
    ]
    if (issue.pull_request) {
      const pr = await gh(`${repoPath(r.name)}/pulls/${number}`)
      parts.push('', `head: ${pr.head?.ref} → base: ${pr.base?.ref} | merged: ${Boolean(pr.merged)} | +${pr.additions} -${pr.deletions} in ${pr.changed_files} files`)
      const files = await gh(`${repoPath(r.name)}/pulls/${number}/files?per_page=50`)
      let budget = 30_000
      for (const f of files || []) {
        parts.push(`\n--- ${f.filename} (${f.status}, +${f.additions} -${f.deletions})`)
        if (f.patch && budget > 0) {
          const p = clip(f.patch, Math.min(4000, budget))
          budget -= p.length
          parts.push(p)
        }
      }
    }
    for (const c of comments || []) parts.push('', `— ${c.user?.login} (${String(c.created_at).slice(0, 10)}):`, clip(c.body || '', 3000))
    return parts.join('\n')
  },

  async github_list_branches({ repo: repoName }, settings) {
    const r = await resolveRepo(repoName, settings)
    const branches = await gh(`${repoPath(r.name)}/branches?per_page=100`)
    return `default: ${r.defaultBranch}\n${(branches || []).map((b) => `${b.name}${b.protected ? ' (protected)' : ''}`).join('\n')}`
  },

  async github_list_commits({ repo: repoName, ref: refName, path: rawPath }, settings) {
    const path = readPath(rawPath, { allowRoot: true })
    const r = await resolveRepo(repoName, settings)
    const q = new URLSearchParams({ sha: refName || r.defaultBranch, per_page: '20' })
    if (path) q.set('path', path)
    const commits = await gh(`${repoPath(r.name)}/commits?${q}`)
    return (commits || []).map((c) => `${c.sha.slice(0, 7)} ${String(c.commit?.author?.date).slice(0, 10)} ${c.commit?.author?.name}: ${c.commit?.message.split('\n')[0]}`).join('\n') || 'No commits.'
  },
}

function clip(s, max) {
  const t = String(s)
  return t.length > max ? `${t.slice(0, max)}\n… (truncated)` : t
}

/**
 * הרצת כלי קריאה. מחזיר טקסט לתוצאת הכלי; שגיאה — is_error.
 * @returns {Promise<{ content: string, isError: boolean }>}
 */
export async function runReadTool(name, input, settings) {
  const parsed = parseToolInput(name, input)
  if (!parsed.ok) return { content: parsed.error, isError: true }
  try {
    return { content: await READ_TOOLS[name](parsed.data, settings), isError: false }
  } catch (err) {
    return { content: err instanceof GithubError ? err.message : `GitHub request failed: ${err?.message || err}`, isError: true }
  }
}

// ===== כלי כתיבה: הכנה (תצוגה מקדימה) וביצוע =====

async function branchHead(repoName, branch) {
  try {
    const r = await gh(`${repoPath(repoName)}/git/ref/heads/${encodePath(branch)}`)
    return r?.object?.sha || null
  } catch (err) {
    if (err.status === 404) return null
    throw err
  }
}

async function fileAt(repoName, path, commitSha) {
  try {
    return await readFileText(repoName, path, commitSha)
  } catch (err) {
    if (err.status === 404) return null
    throw err
  }
}

/**
 * mode של נתיב בעץ של קומיט (100644 / 100755 / 120000 קישור סמלי / 160000 submodule), או null. עובר תיקייה אחר
 * תיקייה (git/trees בלי recursive — לא נחתך במאגר גדול), עם מטמון לכל עץ.
 */
function treeModes(repoName, rootTreeSha) {
  const trees = new Map()
  const entries = (sha) => {
    if (!trees.has(sha)) trees.set(sha, gh(`${repoPath(repoName)}/git/trees/${sha}`).then((t) => t?.tree || []))
    return trees.get(sha)
  }
  return async (path) => {
    const parts = path.split('/')
    let sha = rootTreeSha
    for (let i = 0; i < parts.length; i++) {
      const entry = (await entries(sha)).find((e) => e.path === parts[i])
      if (!entry) return null
      if (i === parts.length - 1) return entry.mode
      if (entry.type !== 'tree') return null
      sha = entry.sha
    }
    return null
  }
}

const short = (sha) => String(sha || '').slice(0, 7)

/**
 * בביצוע: המצב שעליו חושבה התצוגה המקדימה שאושרה (headSha / newBranch מה-preview השמור) מול המצב עכשיו.
 * אישור יכול לחכות ימים — בלי זה, תוכן מלא היה דורס דחיפה חדשה יותר של מישהו אחר, "ענף חדש" היה הופך לקומיט
 * על ענף שנוצר בינתיים, ו-PR היה כולל קומיטים שנדחפו אחרי התצוגה. תצוגה ישנה בלי headSha — בלי בדיקה.
 */
function assertCommitUnchanged(expected, { head, newBranch, baseBranch }, branch) {
  if (typeof expected?.headSha !== 'string') return
  const again = 'Re-read the files and propose the change again.'
  if (expected.newBranch && !newBranch) throw new GithubError(`Branch "${branch}" was created since this change was proposed (it was going to be a new branch). ${again}`, 409)
  if (expected.newBranch === false && newBranch) throw new GithubError(`Branch "${branch}" no longer exists (it was deleted since this change was proposed). ${again}`, 409)
  if (head !== expected.headSha) throw new GithubError(`The branch "${baseBranch}" changed since this change was proposed (expected ${short(expected.headSha)}, now ${short(head)}). ${again}`, 409)
}

/**
 * מחשב את הקומיט המבוקש מול מצב הענף הנוכחי: קבצים חדשים, diff לכל קובץ. משמש גם לתצוגה וגם לביצוע
 * (בביצוע — עם expected, המצב שבתצוגה שאושרה).
 */
async function planCommit(data, settings, expected) {
  const r = await resolveRepo(data.repo, settings, { forWrite: true })
  if (!isSafeBranchName(data.branch)) throw new GithubError(`Invalid branch name "${data.branch}"`, 400)
  if (data.base_branch && !isSafeBranchName(data.base_branch)) throw new GithubError(`Invalid branch name "${data.base_branch}"`, 400)
  // אכיפה בצד שרת (גם בתצוגה וגם בביצוע): אין קומיט ישיר לענף ברירת המחדל — רק ענף עבודה + PR
  if (isExplicitRef(data.branch) || isDefaultBranchRef(data.branch, r.defaultBranch)) {
    throw new GithubError(`Direct commits to the default branch ("${r.defaultBranch}") are not allowed. Commit to a new work branch (e.g. "ai/<short-description>", created from the default branch) and then open a pull request with github_create_pull_request.`, 403)
  }
  const err = validateChanges(data.changes)
  if (err) throw new GithubError(err, 400)
  let head = await branchHead(r.name, data.branch)
  let newBranch = false
  let baseBranch = data.branch
  if (!head) {
    baseBranch = data.base_branch || r.defaultBranch
    head = await branchHead(r.name, baseBranch)
    if (!head) throw new GithubError(`Base branch "${baseBranch}" does not exist`, 400)
    newBranch = true
  }
  assertCommitUnchanged(expected, { head, newBranch, baseBranch }, data.branch)
  const baseTreeSha = (await gh(`${repoPath(r.name)}/git/commits/${head}`)).tree.sha
  const modeOf = treeModes(r.name, baseTreeSha)
  const files = []
  for (const c of data.changes) {
    const current = await fileAt(r.name, c.path, head)
    // קובץ קיים שומר על ה-mode שלו (הרשאת הרצה). Contents API מחזיר לקישור סמלי את תוכן קובץ היעד — כתיבה
    // בנתיב הקישור הייתה מחליפה אותו בקובץ רגיל, ולכן עריכה שלו נדחית.
    let mode = '100644'
    if (current) {
      mode = await modeOf(c.path)
      if (!mode) throw new GithubError(`${c.path}: not found in the tree of ${short(head)}`, 400)
      if (mode === '120000' && c.action !== 'delete') throw new GithubError(`${c.path} is a symbolic link — edit the file it points to instead`, 400)
      if (mode === '160000') throw new GithubError(`${c.path} is a submodule — it cannot be changed here`, 400)
    }
    if (current && current.text == null && c.action !== 'delete') throw new GithubError(`${c.path} is a binary file — it cannot be edited as text`, 400)
    if (c.action === 'create' && current) throw new GithubError(`${c.path} already exists — use action "update"`, 400)
    if (c.action !== 'create' && !current) throw new GithubError(`${c.path} does not exist on ${baseBranch} — use action "create"`, 400)
    let after = null
    if (c.action === 'create') after = c.content
    else if (c.action === 'update') {
      if (typeof c.content === 'string') after = c.content
      else {
        const applied = applyEdits(current.text, c.edits)
        if (!applied.ok) throw new GithubError(`${c.path}: ${applied.error}`, 400)
        after = applied.content
      }
      if (after === current.text) throw new GithubError(`${c.path}: the change leaves the file unchanged`, 400)
    }
    const d = unifiedDiff(current?.text ?? '', after ?? '')
    files.push({ path: c.path, action: c.action, mode, after, added: d.added, removed: d.removed, diff: d.diff, truncated: d.truncated })
  }
  return { repo: r, head, baseTreeSha, newBranch, baseBranch, files }
}

async function planPull(data, settings, expected) {
  const r = await resolveRepo(data.repo, settings, { forWrite: true })
  const base = data.base || r.defaultBranch
  if (!isSafeBranchName(data.head) || !isSafeBranchName(base)) throw new GithubError('Invalid branch name', 400)
  const headSha = await branchHead(r.name, data.head)
  if (!headSha) throw new GithubError(`Branch "${data.head}" does not exist — commit to it first`, 400)
  // ה-PR כולל את מה שב-head: קומיט שנדחף אחרי התצוגה לא אושר. התקדמות של base לא מוסיפה תוכן — לא נבדקת.
  if (typeof expected?.headSha === 'string' && headSha !== expected.headSha) {
    throw new GithubError(`Branch "${data.head}" changed since this pull request was proposed (expected ${short(expected.headSha)}, now ${short(headSha)}). Review the branch and propose the pull request again.`, 409)
  }
  const baseSha = await branchHead(r.name, base)
  if (!baseSha) throw new GithubError(`Base branch "${base}" does not exist`, 400)
  const existing = await gh(`${repoPath(r.name)}/pulls?head=${encodeURIComponent(`${GITHUB_ORG}:${data.head}`)}&state=open&per_page=1`)
  if (existing?.length) throw new GithubError(`An open pull request already exists for ${data.head}: ${existing[0].html_url}`, 409)
  const cmp = await gh(`${repoPath(r.name)}/compare/${encodePath(base)}...${encodePath(data.head)}`)
  if (!cmp.ahead_by) throw new GithubError(`${data.head} has no commits that are not in ${base}`, 400)
  return {
    repo: r,
    base,
    headSha,
    baseSha,
    ahead: cmp.ahead_by,
    files: (cmp.files || []).slice(0, 100).map((f) => ({ path: f.filename, status: f.status, added: f.additions, removed: f.deletions })),
  }
}

/**
 * הכנת הצעת כתיבה: בדיקה מלאה ותצוגה מקדימה (בלי לכתוב כלום). קלט לא תקין / שינוי שאי אפשר להחיל —
 * שגיאה שחוזרת למודל מיד, בלי כרטיס אישור.
 * @returns {Promise<{ ok: true, preview: any } | { ok: false, error: string }>}
 */
export async function prepareWriteAction(name, input, settings) {
  const parsed = parseToolInput(name, input)
  if (!parsed.ok) return { ok: false, error: parsed.error }
  const data = parsed.data
  try {
    if (name === 'github_commit_changes') {
      const plan = await planCommit(data, settings)
      return {
        ok: true,
        preview: {
          repo: plan.repo.name,
          repoPrivate: plan.repo.private,
          branch: data.branch,
          newBranch: plan.newBranch,
          baseBranch: plan.baseBranch,
          headSha: plan.head,
          message: data.message,
          files: plan.files.map(({ after, mode, ...f }) => f),
        },
      }
    }
    if (name === 'github_create_pull_request') {
      const plan = await planPull(data, settings)
      return { ok: true, preview: { repo: plan.repo.name, repoPrivate: plan.repo.private, head: data.head, base: plan.base, headSha: plan.headSha, baseSha: plan.baseSha, title: data.title, body: data.body || '', draft: Boolean(data.draft), ahead: plan.ahead, files: plan.files } }
    }
    return { ok: false, error: `Unknown write tool ${name}` }
  } catch (err) {
    return { ok: false, error: err instanceof GithubError ? err.message : `GitHub request failed: ${err?.message || err}` }
  }
}

/**
 * ביצוע פעולה שאושרה — מחושבת מחדש מול המצב הנוכחי. expected — התצוגה המקדימה שאושרה (actions[].preview):
 * אם הענף השתנה מאז (headSha / newBranch) — נכשל בלי לכתוב כלום.
 * @param {string} name
 * @param {any} input
 * @param {any} settings
 * @param {{ expected?: { headSha?: string, newBranch?: boolean } | null }} [opts]
 * @returns {Promise<{ ok: true, result: any, summary: string } | { ok: false, error: string }>}
 */
export async function executeWriteAction(name, input, settings, { expected = null } = {}) {
  const parsed = parseToolInput(name, input)
  if (!parsed.ok) return { ok: false, error: parsed.error }
  const data = parsed.data
  try {
    if (name === 'github_commit_changes') {
      const plan = await planCommit(data, settings, expected)
      const rp = repoPath(plan.repo.name)
      const tree = []
      for (const f of plan.files) {
        if (f.action === 'delete') tree.push({ path: f.path, mode: f.mode, type: 'blob', sha: null })
        else {
          const blob = await gh(`${rp}/git/blobs`, { method: 'POST', body: { content: f.after, encoding: 'utf-8' } })
          tree.push({ path: f.path, mode: f.mode, type: 'blob', sha: blob.sha })
        }
      }
      const newTree = await gh(`${rp}/git/trees`, { method: 'POST', body: { base_tree: plan.baseTreeSha, tree } })
      const commit = await gh(`${rp}/git/commits`, { method: 'POST', body: { message: `${data.message}\n\n${AI_TRAILER}`, tree: newTree.sha, parents: [plan.head] } })
      if (plan.newBranch) await gh(`${rp}/git/refs`, { method: 'POST', body: { ref: `refs/heads/${data.branch}`, sha: commit.sha } })
      else await gh(`${rp}/git/refs/heads/${encodePath(data.branch)}`, { method: 'PATCH', body: { sha: commit.sha, force: false } })
      const url = `https://github.com/${GITHUB_ORG}/${plan.repo.name}/commit/${commit.sha}`
      return {
        ok: true,
        result: { commitSha: commit.sha, branch: data.branch, newBranch: plan.newBranch, url },
        summary: `Committed ${commit.sha.slice(0, 7)} to ${plan.repo.name}@${data.branch}${plan.newBranch ? ` (new branch from ${plan.baseBranch})` : ''}: ${url}`,
      }
    }
    if (name === 'github_create_pull_request') {
      const plan = await planPull(data, settings, expected)
      const body = `${data.body || ''}\n\n---\n${AI_TRAILER}`.trim()
      const pr = await gh(`${repoPath(plan.repo.name)}/pulls`, { method: 'POST', body: { title: data.title, body, head: data.head, base: plan.base, draft: Boolean(data.draft), maintainer_can_modify: true } })
      return { ok: true, result: { number: pr.number, url: pr.html_url }, summary: `Opened pull request #${pr.number}: ${pr.html_url}` }
    }
    return { ok: false, error: `Unknown write tool ${name}` }
  } catch (err) {
    return { ok: false, error: err instanceof GithubError ? err.message : `GitHub request failed: ${err?.message || err}` }
  }
}

export { listOrgRepos }
