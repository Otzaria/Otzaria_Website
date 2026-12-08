// גרסה ותאריך עדכון לכלים שבדף "כלי עריכה" (/library/editingtools).
//
// הנתונים נטענים בשרת (/api/editing-tools/releases) ולא מהדפדפן: קריאה אחת שמורה במטמון
// במקום כמה קריאות ל-GitHub מכל מבקר, שמגבלת הקצב שלה (60 לשעה בלי אימות) נגמרת מהר.
// הגרסה של העורך האופליין אינה כאן: הוא נבנה באתר עצמו, והגרסה שלו נכתבת בבנייה לקובץ
// public/export-editor/dicta-editor-offline.json (ראו scripts/offline-editor-version.cjs).

const GITHUB_API = 'https://api.github.com/repos'
const REVALIDATE_SECONDS = 15 * 60

/**
 * source: 'release' — הכלי מורד מה-Release האחרון, והגרסה היא התגית שלו.
 * source: 'file' — הכלי מורד ישירות מקובץ בענף הראשי (ה-Release שלו מפגר אחריו), ולכן
 *   הגרסה היא מספר הקומיטים שנגעו בקובץ (עולה באחד בכל שינוי), והתאריך הוא של האחרון שבהם.
 */
export const EDITING_TOOLS = {
  dictaEditor: { repo: 'Otzaria/EditingDictaBooks', source: 'release' },
  orechMenachem: { repo: 'Otzaria/Orech-Menachem', source: 'release' },
  orechMenachemPy: { repo: 'Otzaria/OrechMenachemPy', source: 'release' },
  headerProcessor: { repo: 'Otzaria/Header-processor-and-file-splitter', source: 'release' },
  linkNotes: { repo: 'Otzaria/Link-Notes', source: 'file', path: 'index.html', branch: 'main' },
  otzariaLinker: { repo: 'Otzaria/OtzariaLinker', source: 'file', path: 'index.html', branch: 'main' },
}

// מספר העמוד האחרון מכותרת Link של GitHub. עם per_page=1 זה מספר הפריטים הכולל.
export function lastPageFromLinkHeader(linkHeader) {
  if (!linkHeader) return null
  for (const part of linkHeader.split(',')) {
    const [target, ...params] = part.split(';')
    if (!params.some(param => param.trim() === 'rel="last"')) continue
    try {
      const url = new URL(target.trim().replace(/^</, '').replace(/>$/, ''))
      const page = Number(url.searchParams.get('page'))
      return Number.isInteger(page) && page > 0 ? page : null
    } catch {
      return null
    }
  }
  return null
}

// "v1.0.4" → "1.0.4". המילה "גרסה" כבר מופיעה לפני המספר.
export function formatToolVersion(version) {
  if (version === null || version === undefined || version === '') return ''
  return String(version).replace(/^v(?=\d)/i, '')
}

// קובצי ההורדה של תוכנת עריכת ספרי דיקטה, לפי שמות הקבצים ב-Release.
export function pickDictaDownloads(assets = []) {
  return {
    installer: assets.find(asset => asset.name.includes('Installation'))?.url ?? null,
    portable: assets.find(asset => !asset.name.includes('Installation') && asset.name.endsWith('.exe'))?.url ?? null,
  }
}

// קובץ ה-EXE של עורך מנחם בפייתון. שמו כולל את הגרסה (OrechMenachem_v1.0.6.exe), ולכן
// אין לו כתובת releases/latest/download קבועה, והוא נלקח מה-Release עצמו.
export function pickExeDownload(assets = []) {
  return assets.find(asset => asset.name.toLowerCase().endsWith('.exe'))?.url ?? null
}

// קובץ הגרסה של העורך האופליין, כפי שהבנייה כותבת אותו. ערך לא תקין → null (הדף מוריד בלי גרסה).
export function parseOfflineEditorManifest(data) {
  if (!data || !Number.isInteger(data.version) || data.version < 1) return null
  if (typeof data.releasedAt !== 'string' || Number.isNaN(Date.parse(data.releasedAt))) return null
  const fileName = typeof data.fileName === 'string' && /^[\w.-]+\.html$/.test(data.fileName)
    ? data.fileName
    : `dicta-editor-offline-v${data.version}.html`
  return { version: String(data.version), publishedAt: data.releasedAt, fileName }
}

// שם קובץ להורדה עם מספר הגרסה, למשל "מנהל-הקישורים-אוצריא-v37.html".
export function versionedFileName(baseName, version, separator = '-') {
  const shown = formatToolVersion(version)
  return shown ? `${baseName}${separator}v${shown}.html` : `${baseName}.html`
}

async function githubFetch(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Otzaria-Website' },
    next: { revalidate: REVALIDATE_SECONDS },
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) throw new Error(`GitHub responded ${response.status} for ${url}`)
  return response
}

async function loadLatestRelease(repo) {
  const release = await (await githubFetch(`${GITHUB_API}/${repo}/releases/latest`)).json()
  if (!release || typeof release.tag_name !== 'string') throw new Error(`Invalid release data for ${repo}`)
  return {
    version: release.tag_name,
    publishedAt: typeof release.published_at === 'string' ? release.published_at : null,
    url: typeof release.html_url === 'string' ? release.html_url : `https://github.com/${repo}/releases`,
    assets: Array.isArray(release.assets)
      ? release.assets
        .filter(asset => typeof asset?.name === 'string' && typeof asset?.browser_download_url === 'string')
        .map(asset => ({ name: asset.name, url: asset.browser_download_url }))
      : [],
  }
}

async function loadFileHistory(repo, filePath, branch) {
  const params = new URLSearchParams({ path: filePath, sha: branch, per_page: '1' })
  const response = await githubFetch(`${GITHUB_API}/${repo}/commits?${params}`)
  const commits = await response.json()
  if (!Array.isArray(commits) || commits.length === 0) throw new Error(`No commits for ${repo}/${filePath}`)
  const count = lastPageFromLinkHeader(response.headers.get('link')) ?? commits.length
  const date = commits[0]?.commit?.committer?.date
  return {
    version: String(count),
    publishedAt: typeof date === 'string' ? date : null,
    url: `https://github.com/${repo}/commits/${branch}/${filePath}`,
    assets: [],
  }
}

function loadTool({ repo, source, path: filePath, branch }) {
  return source === 'file' ? loadFileHistory(repo, filePath, branch) : loadLatestRelease(repo)
}

const noCache = (_key, produce) => produce()

/**
 * מחזיר { key: מידע | null } לכל כלי. כשל בכלי אחד לא מפיל את האחרים;
 * אם כולם נכשלו (GitHub לא זמין) — נזרקת שגיאה.
 *
 * cache(key, produce) עוטף כל כלי בנפרד (בראוט: api-cache). כך כשל זמני בכלי אחד אינו
 * נשמר במטמון ואינו מסתיר אותו עד תום ה-TTL, והכלים שנטענו בהצלחה לא נטענים שוב.
 */
export async function getEditingToolReleases(tools = EDITING_TOOLS, { cache = noCache } = {}) {
  const entries = Object.entries(tools)
  const results = await Promise.allSettled(entries.map(([key, tool]) => cache(key, () => loadTool(tool))))
  const releases = {}
  results.forEach((result, index) => {
    const [key, tool] = entries[index]
    if (result.status === 'fulfilled') {
      releases[key] = result.value
    } else {
      console.error(`Failed to load release info for ${tool.repo}:`, result.reason)
      releases[key] = null
    }
  })
  if (entries.length > 0 && Object.values(releases).every(value => value === null)) {
    throw new Error('Failed to load release info for every editing tool')
  }
  return releases
}
