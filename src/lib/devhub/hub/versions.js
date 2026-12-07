/**
 * גרסאות יעד של issues ו-PR (§26 במפרט): פענוח של שם Milestone לגרסה, השוואה בסגנון SemVer, ומשווה מיון
 * שאינו משווה באופן עיוור בין סדרות גרסאות של מאגרים שונים. טהור.
 *
 * עקרונות:
 *  - שם Milestone הוא גרסה רק אם יש בו נקודה ("1.10", "v2.0-beta") או קידומת v ("v2"); "2026-12", "Sprint 12"
 *    ו-"Backlog" אינם גרסאות (null), ואין ניחוש.
 *  - 1.9 לפני 1.10; טרום-גרסה (alpha < beta < rc) לפני הסופית; 2.0 שווה ל-2.0.0.
 *  - סדר המיון של פריטים: עם גרסה, אחר כך Milestone שאינו גרסה (לפי תאריך יעד), ובסוף פריט בלי Milestone.
 *  - כל מאגר מדורג בתוך הסדרה שלו (הגרסה הקרובה ביותר שלו = דירוג 0), ופריטים מאגרים שונים מושווים לפי הדירוג,
 *    לא לפי המספרים. כשהוגדרה גרסת יעד ארגונית (orgVersion) — היא סדרה משותפת אחת.
 */
import { compareNormalized, norm } from '../heNormalize.js'

/** כותרת אבן דרך ארוכה מזה אינה גרסה */
const MAX_INPUT = 120
const NOISE_WORDS = new Set(['version', 'release', 'ver', 'rel', 'v', 'milestone'])
const STAGE_WORDS = { 'אלפא': 'alpha', 'בטא': 'beta' }
const STAGE_RANK = Object.freeze({ dev: 0, nightly: 0, canary: 0, alpha: 1, beta: 2, preview: 3, pre: 3, rc: 4 })

// האורך מוגבל ב-parseVersion (MAX_INPUT), ולכן אין סיכון ל-backtracking
// eslint-disable-next-line security/detect-unsafe-regex
const CORE = /(^|[^A-Za-z0-9.])v?(\d+)\.(\d+)(?:\.(\d+))?|(^|[^A-Za-z0-9.])v(\d+)(?![\d.])/i
// eslint-disable-next-line security/detect-unsafe-regex
const STAGE = /^[\s._-]*(alpha|beta|rc|preview|pre|dev|canary|nightly|אלפא|בטא)(?![A-Za-z\u05d0-\u05ea])(?:[\s._-]*(\d+(?:\.\d+)*))?/i
// eslint-disable-next-line security/detect-unsafe-regex
const HYPHEN_PRE = /^-([0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)/

function preIdentifiers(rest) {
  const stage = STAGE.exec(rest)
  if (stage) {
    const word = STAGE_WORDS[stage[1]] || stage[1].toLowerCase()
    return [word, ...(stage[2] ? stage[2].split('.').map(Number) : [])]
  }
  const generic = HYPHEN_PRE.exec(rest)
  if (!generic) return []
  return generic[1].split('.').flatMap((id) => {
    if (/^\d+$/.test(id)) return [Number(id)]
    const m = /^([A-Za-z]+)(\d+)$/.exec(id)
    return m ? [m[1].toLowerCase(), Number(m[2])] : [id.toLowerCase()]
  })
}

/**
 * @param {unknown} input  שם Milestone / גרסה
 * @returns {{ raw: string, product: string|null, major: number, minor: number, patch: number, pre: (string|number)[] } | null}
 */
export function parseVersion(input) {
  if (typeof input !== 'string' || input.length > MAX_INPUT) return null
  const s = input.trim()
  if (!s) return null
  const m = CORE.exec(s)
  if (!m) return null
  const lead = m[1] ?? m[5] ?? ''
  const start = m.index + lead.length
  const major = Number(m[2] ?? m[6])
  const minor = Number(m[3] ?? 0)
  const patch = Number(m[4] ?? 0)
  const words = (s.slice(0, start).match(/[A-Za-z][A-Za-z0-9_-]*/g) || []).map((w) => w.toLowerCase()).filter((w) => !NOISE_WORDS.has(w))
  const pre = preIdentifiers(s.slice(m.index + m[0].length))
  return {
    raw: `${major}.${minor}.${patch}${pre.length ? `-${pre.join('.')}` : ''}`,
    product: words.length ? words.join(' ') : null,
    major, minor, patch, pre,
  }
}

function comparePreId(x, y) {
  const nx = typeof x === 'number'
  const ny = typeof y === 'number'
  if (nx && ny) return Math.sign(x - y)
  if (nx) return -1
  if (ny) return 1
  const rx = STAGE_RANK[x]
  const ry = STAGE_RANK[y]
  if (rx !== undefined && ry !== undefined && rx !== ry) return rx < ry ? -1 : 1
  return x < y ? -1 : x > y ? 1 : 0
}

/** השוואת שתי גרסאות מפוענחות (parseVersion): -1 / 0 / 1 */
export function compareVersions(a, b) {
  for (const k of ['major', 'minor', 'patch']) if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1
  const pa = a.pre || []
  const pb = b.pre || []
  // לגרסה סופית (בלי טרום-גרסה) קדימות על כל טרום-גרסה שלה
  if (!pa.length || !pb.length) return pa.length === pb.length ? 0 : pa.length ? -1 : 1
  for (let i = 0; i < Math.min(pa.length, pb.length); i += 1) {
    const c = comparePreId(pa[i], pb[i])
    if (c) return c
  }
  return Math.sign(pa.length - pb.length)
}

/**
 * שדה version של WorkItem: הגרסה שבשם ה-Milestone, יחד עם גרסת היעד הארגונית (אם הוגדרה). null — אין אף אחת.
 * @param {{ title?: string }|null|undefined} milestone
 * @param {string|null} [orgVersion]
 */
export function deriveItemVersion(milestone, orgVersion = null) {
  const parsed = parseVersion(milestone?.title)
  const org = orgVersion && parseVersion(orgVersion) ? orgVersion : null
  if (!parsed && !org) return null
  return { ...(parsed || { raw: null, product: null, major: null, minor: null, patch: null, pre: [] }), orgVersion: org }
}

const ORG_SERIES = '\u0000org'

function seriesOf(item) {
  const org = item.version?.orgVersion ? parseVersion(item.version.orgVersion) : null
  if (org) return { series: ORG_SERIES, ver: org }
  if (item.version && item.version.raw != null && item.version.major != null) return { series: `repo:${String(item.repo || '').toLowerCase()}`, ver: item.version }
  return null
}

/**
 * משווה לפי גרסת יעד. universe — כל הפריטים שמהם מחושב הדירוג (לא רק מה שמוצג, כדי שסינון לא ישנה את הסדר היחסי).
 * dir:'desc' הופך את הסדר בתוך כל שכבה, אך פריט בלי גרסה נשאר אחרי כולם.
 * @param {{ repo?: string, version?: object|null, milestone?: {title?:string, dueOn?:string|null}|null }[]} universe
 * @param {{ dir?: 'asc'|'desc' }} [opts]
 * @returns {(a: object, b: object) => number}
 */
export function createTargetVersionComparator(universe, { dir = 'asc' } = {}) {
  const sign = dir === 'desc' ? -1 : 1
  const bySeries = new Map()
  for (const it of universe) {
    const s = seriesOf(it)
    if (!s) continue
    const list = bySeries.get(s.series) || new Map()
    list.set(`${s.ver.major}.${s.ver.minor}.${s.ver.patch}-${(s.ver.pre || []).join('.')}`, s.ver)
    bySeries.set(s.series, list)
  }
  const rankMaps = new Map()
  for (const [series, versions] of bySeries) {
    const sorted = [...versions].sort((x, y) => compareVersions(x[1], y[1]))
    rankMaps.set(series, new Map(sorted.map(([key], i) => [key, i])))
  }
  const keyCache = new Map() // מפתח המיון של פריט (פענוח גרסה) מחושב פעם אחת, לא בכל השוואה
  const keyOf = (it) => {
    let k = keyCache.get(it)
    if (!k) { k = computeKey(it); keyCache.set(it, k) }
    return k
  }
  const computeKey = (it) => {
    const s = seriesOf(it)
    if (s) {
      const key = `${s.ver.major}.${s.ver.minor}.${s.ver.patch}-${(s.ver.pre || []).join('.')}`
      return { tier: 0, series: s.series, rank: rankMaps.get(s.series)?.get(key) ?? 0 }
    }
    return it.milestone ? { tier: 1, due: it.milestone.dueOn || null, title: norm(it.milestone.title || '') } : { tier: 2 }
  }
  return (a, b) => {
    const ka = keyOf(a)
    const kb = keyOf(b)
    if (ka.tier !== kb.tier) return ka.tier - kb.tier
    if (ka.tier === 0) {
      if (ka.rank !== kb.rank) return sign * (ka.rank - kb.rank)
      return ka.series === kb.series ? 0 : ka.series < kb.series ? -1 : 1
    }
    if (ka.tier === 1) {
      if (ka.due !== kb.due) {
        if (!ka.due) return 1
        if (!kb.due) return -1
        return sign * (ka.due < kb.due ? -1 : 1)
      }
      return sign * compareNormalized(ka.title, kb.title)
    }
    return 0
  }
}
