/**
 * כלי הגיטהאב של צ'אט ה-AI — החלקים הטהורים (githubEdits.test.mjs): שם מאגר, מדיניות גישה, בדיקת שינויים,
 * החלת עריכות (החלפת טקסט מדויק) ו-diff לתצוגה המקדימה של כרטיס האישור.
 */

export const GITHUB_ORG = 'Otzaria'

/**
 * שם המאגר בתוך הארגון ("otzaria" / "Otzaria/otzaria" / כתובת github.com) → "otzaria", או null.
 * רק מאגרים של הארגון.
 */
export function normalizeRepoName(input) {
  let s = String(input || '').trim()
  const url = /^https?:\/\/github\.com\/([^/]+)\/([^/#?]+)/i.exec(s)
  if (url) s = `${url[1]}/${url[2]}`
  s = s.replace(/\.git$/i, '')
  const parts = s.split('/')
  if (parts.length === 2) {
    if (parts[0].toLowerCase() !== GITHUB_ORG.toLowerCase()) return null
    s = parts[1]
  } else if (parts.length !== 1) return null
  return /^[A-Za-z0-9._-]{1,100}$/.test(s) ? s : null
}

/**
 * האם ה-AI רשאי לגשת למאגר: ציבורי — תמיד; פרטי — רק אם ברשימת ההיתר של המנהל.
 * @param {{ name: string, private: boolean } | null | undefined} repo  מהרשימה של הארגון
 * @param {string[]} allowlist
 */
export function isRepoAllowed(repo, allowlist) {
  if (!repo) return false
  if (!repo.private) return true
  const allowed = new Set((allowlist || []).map((n) => String(n).toLowerCase()))
  return allowed.has(String(repo.name).toLowerCase())
}

/** נתיב קובץ תקין במאגר: יחסי, בלי "..", בלי .git ובלי תווי בקרה */
export function isSafeRepoPath(p) {
  const s = String(p || '')
  if (!s || s.length > 400 || s.startsWith('/') || s.endsWith('/') || /[\u0000-\u001f\\]/.test(s)) return false
  return s.split('/').every((seg) => seg && seg !== '.' && seg !== '..' && seg.toLowerCase() !== '.git')
}

/**
 * נתיב מוגן מכתיבה (רשימת חסימה): הגדרות CI/אוטומציה והרשאות סקירה — כל מה שתחת `.github/` (workflows, dependabot וכו')
 * וקובץ CODEOWNERS בכל מקום (שורש, docs, .github). השוואה בלי תלות באותיות, אחרי נרמול הנתיב (קו נטוי כפול / "." / סיומת "/").
 * מיועד לכתיבה בלבד (validateChanges); קריאה נשארת מותרת.
 * @returns {boolean}
 */
export function isProtectedWritePath(p) {
  const segs = String(p || '').normalize('NFKC').toLowerCase().split('/').filter((seg) => seg && seg !== '.')
  if (segs.length === 0) return false
  return segs[0] === '.github' || segs[segs.length - 1] === 'codeowners'
}

/** שם ענף תקין (כללי git check-ref-format, בקירוב שמרני) */
export function isSafeBranchName(b) {
  const s = String(b || '')
  if (!s || s.length > 200 || s.startsWith('-') || s.startsWith('/') || s.endsWith('/') || s.endsWith('.lock') || s.endsWith('.')) return false
  if (/[\u0000-\u0020~^:?*[\\\u007f]/.test(s) || s.includes('..') || s.includes('@{') || s.includes('//')) return false
  return true
}

/**
 * האם `branch` הוא ענף ברירת המחדל של המאגר — בלי תלות באותיות, וגם בצורת ref מלאה ("refs/heads/main").
 * מקור אחד לאכיפת "ה-AI לא עושה קומיט ישיר לענף הראשי" (planCommit בצד שרת; גם בתצוגה וגם בביצוע).
 * שם שמתחיל ב-"refs/" נחשב ל-ref מפורש ולכן נדחה בנפרד (isSafeWorkBranchName).
 * @param {string} branch
 * @param {string} defaultBranch
 * @returns {boolean}
 */
export function isDefaultBranchRef(branch, defaultBranch) {
  const norm = (b) => String(b || '').normalize('NFKC').trim().replace(/^refs\/heads\//i, '').toLowerCase()
  const d = norm(defaultBranch)
  return d !== '' && norm(branch) === d
}

/** שם ref מפורש ("refs/…") אינו שם ענף עבודה תקין — הכלי מקבל שם ענף בלבד */
export function isExplicitRef(branch) {
  return /^refs\//i.test(String(branch || '').normalize('NFKC').trim())
}

/**
 * בדיקת רשימת השינויים שהמודל הציע (לפני שמביאים את הקבצים מגיטהאב).
 * @param {any} changes
 * @returns {string | null} הודעת שגיאה, או null כשתקין
 */
export function validateChanges(changes) {
  if (!Array.isArray(changes) || changes.length === 0) return 'changes must be a non-empty array'
  if (changes.length > 50) return 'too many files in one commit (max 50)'
  const seen = new Set()
  for (const c of changes) {
    if (!c || typeof c !== 'object') return 'each change must be an object'
    if (!isSafeRepoPath(c.path)) return `invalid path: ${c.path}`
    if (isProtectedWritePath(c.path)) return `הנתיב ${c.path} מוגן מפני כתיבה (תיקיית .github וקובצי CODEOWNERS) — יש לערוך אותו ידנית`
    if (seen.has(c.path)) return `duplicate path: ${c.path}`
    seen.add(c.path)
    if (!['create', 'update', 'delete'].includes(c.action)) return `invalid action for ${c.path}: ${c.action}`
    if (c.action === 'create' && typeof c.content !== 'string') return `create ${c.path}: content is required`
    if (c.action === 'update') {
      const hasContent = typeof c.content === 'string'
      const hasEdits = Array.isArray(c.edits) && c.edits.length > 0
      if (hasContent === hasEdits) return `update ${c.path}: provide either content (full file) or edits, not both`
      if (hasEdits && c.edits.some((e) => typeof e?.old_text !== 'string' || !e.old_text || typeof e?.new_text !== 'string')) {
        return `update ${c.path}: each edit needs non-empty old_text and a new_text string`
      }
    }
    if (typeof c.content === 'string' && c.content.length > 1_000_000) return `${c.path}: content too large (max 1MB per file)`
  }
  return null
}

/**
 * החלת עריכות על תוכן קובץ: כל old_text חייב להופיע בדיוק פעם אחת (במצב שאחרי העריכות הקודמות).
 * קובץ עם CRLF — עריכות עם LF מותאמות אליו.
 * @param {string} content
 * @param {{ old_text: string, new_text: string }[]} edits
 * @returns {{ ok: true, content: string } | { ok: false, error: string }}
 */
export function applyEdits(content, edits) {
  let out = String(content)
  const crlf = out.includes('\r\n')
  for (let i = 0; i < edits.length; i++) {
    let oldText = edits[i].old_text
    let newText = edits[i].new_text
    if (crlf && !oldText.includes('\r\n')) {
      oldText = oldText.replace(/\n/g, '\r\n')
      newText = newText.replace(/\r?\n/g, '\r\n')
    }
    const first = out.indexOf(oldText)
    if (first < 0) return { ok: false, error: `edit ${i + 1}: old_text not found in the file (read the file again and copy the exact text)` }
    if (out.indexOf(oldText, first + 1) >= 0) return { ok: false, error: `edit ${i + 1}: old_text appears more than once — include more surrounding lines to make it unique` }
    out = out.slice(0, first) + newText + out.slice(first + oldText.length)
  }
  return { ok: true, content: out }
}

/**
 * diff מאוחד (unified) בין שני טקסטים, לתצוגה. מקצר קידומת/סיומת משותפות; באמצע — LCS כשהוא קטן מספיק,
 * אחרת הכל "הוסר/נוסף". maxLines — חיתוך הפלט.
 * @returns {{ diff: string, added: number, removed: number, truncated: boolean }}
 */
export function unifiedDiff(before, after, { context = 3, maxLines = 400 } = {}) {
  const a = splitLines(before)
  const b = splitLines(after)
  let pre = 0
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++
  let suf = 0
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++
  const midA = a.slice(pre, a.length - suf)
  const midB = b.slice(pre, b.length - suf)
  /** @type {Array<[' '|'-'|'+', string]>} */
  const ops = []
  for (let i = Math.max(0, pre - context); i < pre; i++) ops.push([' ', a[i]])
  if (midA.length * midB.length <= 2_000_000) {
    ops.push(...lcsOps(midA, midB))
  } else {
    for (const l of midA) ops.push(['-', l])
    for (const l of midB) ops.push(['+', l])
  }
  for (let i = a.length - suf; i < Math.min(a.length, a.length - suf + context); i++) ops.push([' ', a[i]])
  const added = ops.filter((o) => o[0] === '+').length
  const removed = ops.filter((o) => o[0] === '-').length
  const lines = expandNoEol(collapseContext(ops, context))
  // שורות שלא נכללו כלל לפני ההקשר הראשון / אחרי האחרון
  if (pre > context && lines[0] !== '…') lines.unshift('…')
  if (suf > context && lines[lines.length - 1] !== '…') lines.push('…')
  const truncated = lines.length > maxLines
  return { diff: (truncated ? lines.slice(0, maxLines) : lines).join('\n'), added, removed, truncated }
}

/** סימון פנימי לשורה אחרונה בלי ירידת שורה (NUL לא מופיע בקובץ טקסט — קובץ עם NUL נחשב בינארי ונדחה) */
const NO_EOL = '\u0000'
const NO_EOL_NOTE = '\\ No newline at end of file'

/**
 * שורות הקובץ. ה-"\n" שבסוף הקובץ מסיים את השורה האחרונה ואינו שורה ריקה נוספת; שורה אחרונה בלי "\n"
 * מסומנת, כך ש-"a" מול "a\n" נראים שונים (כמו ב-git) ושינוי של ירידת השורה בלבד לא נעלם מה-diff.
 */
function splitLines(s) {
  const t = String(s ?? '').replace(/\r\n/g, '\n')
  if (t === '') return []
  const lines = t.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  else lines[lines.length - 1] += NO_EOL
  return lines
}

/** שורת פלט עם סימון "בלי ירידת שורה" → השורה עצמה ואחריה הערה בסגנון git */
function expandNoEol(lines) {
  return lines.flatMap((l) => (l.endsWith(NO_EOL) ? [l.slice(0, -1), NO_EOL_NOTE] : [l]))
}

function lcsOps(a, b) {
  const n = a.length
  const m = b.length
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  }
  const ops = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push([' ', a[i]])
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) ops.push(['-', a[i++]])
    else ops.push(['+', b[j++]])
  }
  while (i < n) ops.push(['-', a[i++]])
  while (j < m) ops.push(['+', b[j++]])
  return ops
}

/** שורות הקשר רחוקות משינוי מתקצרות ל"…" */
function collapseContext(ops, context) {
  const keep = ops.map(() => false)
  ops.forEach((o, i) => {
    if (o[0] === ' ') return
    for (let k = Math.max(0, i - context); k <= Math.min(ops.length - 1, i + context); k++) keep[k] = true
  })
  const out = []
  let skipping = false
  ops.forEach((o, i) => {
    if (keep[i]) {
      out.push(`${o[0]}${o[1]}`)
      skipping = false
    } else if (!skipping) {
      out.push('…')
      skipping = true
    }
  })
  return out
}

/** שורת המקור שנוספת לכל קומיט ו-PR שה-AI יוצר */
export const AI_TRAILER = 'נוצר באמצעות Otzaria AI (צ\'אט ה-AI באתר אוצריא), באישור משתמש מורשה.'
