/**
 * גישה ל-GitHub עבור צ'אט ה-AI — דרך הטוקן של Otzaria Bot (lib/github/botToken.js): קומיטים ו-PR יוצאים
 * בשם otzaria-bot[bot], וקומיטים שנוצרים ב-API שלו מאומתים (Verified).
 *
 * רשימת המאגרים של הארגון נשמרת בזיכרון ל-10 דקות. מאגר פרטי מופיע רק אם ההתקנה של הבוט כוללת אותו.
 */
import { getGithubToken, resolveGithubToken } from '@/lib/github/botToken'
import { GITHUB_ORG, isRepoAllowed, normalizeRepoName } from './githubEdits.js'

const API = 'https://api.github.com'
const TIMEOUT_MS = 25_000
const REPOS_TTL_MS = 10 * 60 * 1000

export class GithubError extends Error {
  constructor(message, status) {
    super(message)
    this.status = status
  }
}

/** האם יש בכלל טוקן גיטהאב בשרת (App או טוקן אישי) */
export function githubConfigured() {
  return Boolean(getGithubToken())
}

/**
 * קריאה ל-GitHub API. path מתחיל ב-"/". מחזיר JSON (או טקסט כש-raw).
 * @param {string} path
 * @param {{ method?: string, body?: any, accept?: string, raw?: boolean }} [opts]
 */
export async function gh(path, { method = 'GET', body, accept = 'application/vnd.github+json', raw = false } = {}) {
  // מקטע "." / ".." (גם מקודד כ-%2e) מנורמל ע"י URL ב-fetch לנתיב אחר — גם של מאגר אחר, פרטי ולא מורשה
  const pathname = path.split('?')[0]
  if (pathname.split('/').some((seg) => /^(?:\.|%2e){1,2}$/i.test(seg))) {
    throw new GithubError(`Invalid path "${pathname}" — "." and ".." segments are not allowed`, 400)
  }
  const token = await resolveGithubToken(getGithubToken(), `${API}/repos/${GITHUB_ORG}/x`)
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Accept: accept,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'otzaria-ai',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'follow',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) {
    let detail = ''
    try {
      const j = await res.json()
      detail = j?.message || ''
      if (Array.isArray(j?.errors) && j.errors.length) detail += ` (${j.errors.map((e) => e.message || e.code).filter(Boolean).join('; ')})`
    } catch {
      /* בלי גוף */
    }
    throw new GithubError(`GitHub ${method} ${path.split('?')[0]} → ${res.status}${detail ? `: ${detail}` : ''}`, res.status)
  }
  if (res.status === 204) return null
  return raw ? res.text() : res.json()
}

let reposCache = null

/**
 * כל המאגרים של הארגון שהבוט רואה.
 * @returns {Promise<Array<{ name: string, description: string|null, private: boolean, archived: boolean, fork: boolean, defaultBranch: string, language: string|null, pushedAt: string|null, url: string }>>}
 */
export async function listOrgRepos({ force = false } = {}) {
  if (!force && reposCache && reposCache.expiresAt > Date.now()) return reposCache.repos
  const repos = []
  for (let page = 1; page <= 10; page++) {
    const batch = await gh(`/orgs/${GITHUB_ORG}/repos?type=all&per_page=100&page=${page}&sort=pushed`)
    for (const r of batch || []) {
      repos.push({
        name: r.name,
        description: r.description || null,
        private: Boolean(r.private),
        archived: Boolean(r.archived),
        fork: Boolean(r.fork),
        defaultBranch: r.default_branch || 'main',
        language: r.language || null,
        pushedAt: r.pushed_at || null,
        url: r.html_url,
      })
    }
    if (!batch || batch.length < 100) break
  }
  reposCache = { repos, expiresAt: Date.now() + REPOS_TTL_MS }
  return repos
}

/** המאגרים שה-AI רשאי לגשת אליהם (ציבוריים + פרטיים שברשימת ההיתר) */
export async function accessibleRepos(settings) {
  const all = await listOrgRepos()
  return all.filter((r) => isRepoAllowed(r, settings?.privateRepoAllowlist))
}

/** השגיאה למאגר שאינו זמין למודל (לא קיים, אין לבוט גישה, או פרטי שלא הופעל) */
export function repoUnavailableMessage(name) {
  return `Repository "${name}" is not available: it was not found in ${GITHUB_ORG}, otzaria-bot has no access to it, or it is a private repository that is not enabled for the AI (an administrator can enable private repositories in the AI admin screen).`
}

/**
 * מאגר לפי שם, אחרי בדיקת גישה. זורק שגיאה ברורה (באנגלית — היא חוזרת למודל כתוצאת כלי).
 * @returns {Promise<Awaited<ReturnType<typeof listOrgRepos>>[number]>}
 */
export async function resolveRepo(input, settings, { forWrite = false } = {}) {
  const name = normalizeRepoName(input)
  if (!name) throw new GithubError(`Invalid repository "${input}" — use a repository name from the ${GITHUB_ORG} organization`, 400)
  const all = await listOrgRepos()
  const repo = all.find((r) => r.name.toLowerCase() === name.toLowerCase())
  // מאגר שלא קיים ומאגר פרטי שלא הופעל — אותה תשובה בדיוק, כדי לא לאשר שמאגר פרטי בשם הזה קיים
  if (!repo || !isRepoAllowed(repo, settings?.privateRepoAllowlist)) throw new GithubError(repoUnavailableMessage(name), 404)
  if (forWrite && repo.archived) throw new GithubError(`Repository "${repo.name}" is archived (read-only)`, 403)
  return repo
}

export const repoPath = (name) => `/repos/${GITHUB_ORG}/${encodeURIComponent(name)}`

/** קידוד נתיב קובץ לכתובת (כל מקטע בנפרד) */
export const encodePath = (p) => String(p).split('/').map(encodeURIComponent).join('/')
