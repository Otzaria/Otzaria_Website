/**
 * שכפול issue למאגר אחר (§30) — פעולה נפרדת מהעברה ומטיפול בכפילויות דיווחים:
 *   העברה  = ה-issue עצמו עובר (נייטיבי של GitHub), ושום דבר לא נשאר במקור.
 *   שכפול  = issue חדש ביעד לעבודה מקבילה; המקור נשאר פתוח ובבעלות שלו, עם קישור דו-כיווני.
 *   כפילות = כמה דיווחים על אותה תקלה (reportId נפרד לכל דיווח; ראו 52 §2). שכפול לא סוגר ולא מסמן ככפילות.
 *
 * מה נעשה: טיוטה ניתנת לעריכה (כותרת וגוף) לפני יצירה; תוויות מתאימות בלבד (קיימות ביעד, לא תוויות דיווח וסטטוס);
 * מטפלים רק עם גישה ביעד; גרסת יעד רק מגרסאות היעד; תגובות של אחרים לא מועתקות; מידע מוגן מוסר (מיילים, טוקנים,
 * נתיבי משתמש, הערות HTML, שורות מזהה דיווח); אזכורי @ מנוטרלים (בלי התראות); #מספר מוחלף במאגר המקור.
 * קישור המדווח לא מועתק (נשאר על המקור) — אחרת כל סגירה תשלח מייל פעמיים.
 * ניסיון חוזר בטוח: cloneKey יציב (מקור + יעד + ordinal), סימן מזהה בגוף שמאפשר לחפש אחרי נתק, ויומן ריצה (journal.js).
 */
import { createHash } from 'node:crypto'
import { redactPersonalData } from '../../app-reports/redact.js'
import { runSteps } from './journal.js'

const REPORT_LABELS = ['from-app', 'auto-report']
const NEVER_COPY = new Set([...REPORT_LABELS, 'from-forum', 'duplicate', 'wontfix', 'invalid'])
const STATUS_LABEL_RE = /^(status|triage|waiting|blocked|claimed|ממתין|חסום|נלקח|בטיפול)/i
const COPY_KINDS = new Set(['classification', 'area', 'difficulty'])
const FALLBACK_COPY = new Set(['bug', 'enhancement', 'documentation', 'good first issue', 'help wanted', 'question'])
const MAX_TITLE = 256
const MAX_BODY = 60_000
const lc = (s) => String(s ?? '').toLowerCase()
const has = (list, x) => (list || []).some((y) => lc(y) === lc(x))
const sha = (s) => createHash('sha256').update(s).digest('hex')

/** פתיחות מאגר: ציבורי > פנימי > פרטי. ערך לא ידוע נחשב פרטי (כשל סגור). */
const VIS_RANK = { public: 2, internal: 1, private: 0 }
export const visibilityRank = (v) => VIS_RANK[lc(v)] ?? 0

export const cloneMarker = (key) => `<!-- otzaria-clone:${key} -->`
export const cloneLinkMarker = (key) => `<!-- otzaria-clone-link:${key} -->`

const REPORT_LINE_RE = /(report[\s_-]?id|reply[\s_-]?token|מזהה[\s_-]?דיווח|טוקן[\s_-]?תשובה)\s*[:=]|\/(?:library\/developers|app-reports)\/[^\s)]*report/i
const MENTION_RE = /(^|[^\w`@/])@([A-Za-z0-9][A-Za-z0-9-]{0,38})(?![\w-])/g
const BARE_REF_RE = /(^|[^\w/#.-])#(\d{1,6})\b/g

/**
 * הסרת מידע מוגן מטקסט לפני שהוא נכנס ל-issue חדש. אידמפוטנטי.
 * @returns {{ text: string, removed: { hiddenComments: number, reportLines: number, mentions: number, refsRewritten: number, personalData: boolean } }}
 */
export function scrubCloneText(input, { sourceRepo }) {
  let text = String(input ?? '')
  const removed = { hiddenComments: 0, reportLines: 0, mentions: 0, refsRewritten: 0, personalData: false }
  text = text.replace(/<!--[\s\S]*?-->/g, () => { removed.hiddenComments += 1; return '' })
  text = text.split('\n').filter((line) => { if (REPORT_LINE_RE.test(line)) { removed.reportLines += 1; return false } return true }).join('\n')
  const redacted = redactPersonalData(text)
  removed.personalData = redacted !== text
  text = redacted
  text = text.replace(MENTION_RE, (_m, pre, login) => { removed.mentions += 1; return `${pre}\`@${login}\`` })
  text = text.replace(BARE_REF_RE, (_m, pre, n) => { removed.refsRewritten += 1; return `${pre}Otzaria/${sourceRepo}#${n}` })
  return { text: text.replace(/\n{3,}/g, '\n\n').trim(), removed }
}

function pickLabels(source, target) {
  const kinds = source.labelKinds
  const copy = []
  const dropped = []
  for (const name of source.labels || []) {
    const l = lc(name)
    if (REPORT_LABELS.includes(l)) dropped.push({ name, reason: 'תווית דיווח מהתוכנה — לא מועתקת, כדי שהשכפול לא יזוהה כדיווח ולא יישלחו הודעות למדווח' })
    else if (NEVER_COPY.has(l) || STATUS_LABEL_RE.test(name)) dropped.push({ name, reason: 'תווית של מצב או סיווג פנימי של המקור — לא מועתקת' })
    else if (!has(target.labels, name)) dropped.push({ name, reason: 'לא קיימת במאגר היעד' })
    else if (kinds ? !COPY_KINDS.has(kinds[name]) : !FALLBACK_COPY.has(l)) dropped.push({ name, reason: 'לא תווית סיווג מתאימה להעתקה' })
    else copy.push(name)
  }
  return { copy, dropped }
}

/**
 * @param {{
 *  source: { repo:string, number:number, nodeId:string, title:string, body?:string, url:string, state?:string, visibility?:string, labels?:string[], labelKinds?:Record<string,string>, assignees?:string[], milestone?:string|null, reportLink?:object|null },
 *  target: { repo:string, found:boolean, archived?:boolean, issuesEnabled:boolean, visibility?:string, labels:string[], assignableLogins:string[], milestones:{title:string, number:number}[] },
 *  edits?: { title?:string, body?:string, labels?:string[], assignees?:string[], milestoneTitle?:string|null },
 *  viewer?: { login?: string }, ordinal?: number, existingClone?: { number:number, url?:string }|null,
 * }} input
 */
export function buildClonePlan({ source, target, edits = {}, ordinal = 1, existingClone = null }) {
  const blockers = []
  const warnings = []
  const block = (code, he) => blockers.push({ code, he })
  const warn = (code, he) => warnings.push({ code, he })

  if (!target?.found) block('target_missing', 'מאגר היעד לא נמצא (או שאין גישה אליו).')
  if (target?.found && target.archived) block('target_archived', 'מאגר היעד בארכיון.')
  if (target?.found && !target.issuesEnabled) block('issues_disabled', 'ב-Issues של מאגר היעד כבויים.')
  if (lc(source.repo) === lc(target?.repo)) block('same_repo', 'מאגר היעד זהה למאגר המקור. שכפול הוא בין מאגרים שונים.')
  // תוכן עובר מהמקור ליעד: יעד פתוח יותר מהמקור חושף אותו. שם היעד נכתב במקור (link-back): מקור פתוח יותר מהיעד חושף את שם המאגר.
  const srcRank = visibilityRank(source.visibility)
  const tgtRank = visibilityRank(target?.visibility)
  if (target?.found && srcRank < tgtRank) {
    block(lc(source.visibility) === 'private' && lc(target.visibility) === 'public' ? 'private_to_public' : 'visibility_leak',
      'אי אפשר לשכפל ממאגר מוגבל יותר למאגר פתוח יותר (פרטי ← פנימי/ציבורי, פנימי ← ציבורי): התוכן היה נחשף.')
  }
  const linkBackRedacted = Boolean(target?.found) && tgtRank < srcRank
  if (linkBackRedacted) warn('link_back_redacted', 'מאגר היעד מוגבל יותר מהמקור: ההערה שתיכתב במקור לא תכלול את שם המאגר, המספר או הקישור, כדי לא לחשוף אותם.')

  const cloneKey = sha(`clone|${source.nodeId}|${lc(target?.repo)}|${ordinal}`).slice(0, 32)
  const marker = cloneMarker(cloneKey)
  if (existingClone) block('already_cloned', `ה-issue כבר שוכפל ל-${target?.repo}#${existingClone.number}. כדי ליצור שכפול נוסף בכוונה, יש לבקש שכפול שני במפורש.`)

  const title = (edits.title ?? source.title ?? '').trim()
  if (!title || title.length > MAX_TITLE) block('title_invalid', `הכותרת חייבת להכיל 1 עד ${MAX_TITLE} תווים.`)

  // גוף: ערוך או מקורי, אחרי הסרת מידע מוגן
  const banner = `> שוכפל מ-[Otzaria/${source.repo}#${source.number}](${source.url}). המקור נשאר פתוח, וההתקדמות כאן נפרדת ממנו.`
  // The editable draft includes our provenance banner. Refreshing that draft must not prepend it again.
  const rawBody = edits.body ?? source.body ?? ''
  const editableBody = edits.body != null && rawBody.startsWith(`${banner}\n\n`) ? rawBody.slice(banner.length + 2) : rawBody
  const scrubbed = scrubCloneText(editableBody, { sourceRepo: source.repo })
  const body = `${banner}\n\n${scrubbed.text}\n\n${marker}`.replace(/\n{3,}/g, '\n\n')
  if (body.length > MAX_BODY) block('body_too_long', 'הגוף ארוך מדי.')

  // תוויות
  const picked = pickLabels(source, target || { labels: [] })
  let labels = picked.copy
  const dropped = { labels: picked.dropped, assignees: [] }
  if (Array.isArray(edits.labels)) {
    labels = []
    dropped.labels = []
    for (const name of edits.labels) {
      if (REPORT_LABELS.includes(lc(name)) || NEVER_COPY.has(lc(name))) dropped.labels.push({ name, reason: 'תווית דיווח או סיווג פנימי — אסור להוסיף לשכפול' })
      else if (!has(target?.labels, name)) dropped.labels.push({ name, reason: 'לא קיימת במאגר היעד' })
      else labels.push(name)
    }
  }

  // מטפלים
  let assignees
  if (Array.isArray(edits.assignees)) {
    assignees = [...new Set(edits.assignees)]
    for (const a of assignees) if (!has(target?.assignableLogins, a)) block('assignee_no_access', `למטפל ${a} אין גישה למאגר היעד.`)
  } else {
    assignees = []
    for (const a of source.assignees || []) {
      if (has(target?.assignableLogins, a)) assignees.push(a)
      else dropped.assignees.push({ login: a, reason: 'אין גישה למאגר היעד' })
    }
  }

  // גרסת יעד: רק מגרסאות היעד
  let milestone = null
  if (edits.milestoneTitle) {
    const m = (target?.milestones || []).find((x) => x.title === edits.milestoneTitle)
    if (m) milestone = { title: m.title, number: m.number }
    else block('milestone_missing', `גרסת היעד "${edits.milestoneTitle}" לא קיימת במאגר היעד.`)
  } else if (source.milestone) warn('milestone_not_copied', `ה-milestone "${source.milestone}" של המקור לא מועתק. אפשר לבחור גרסת יעד מהגרסאות של ${target?.repo ?? 'היעד'}.`)

  if (scrubbed.removed.hiddenComments || scrubbed.removed.reportLines || scrubbed.removed.personalData) {
    warn('scrubbed', 'הוסר מידע מוגן מהגוף (פרטים אישיים, הערות נסתרות או שורות מזהה דיווח). בדקו שהטקסט עדיין ברור.')
  }
  if (scrubbed.removed.mentions) warn('mentions_neutralized', `${scrubbed.removed.mentions} אזכורי @ נוטרלו כדי שלא יישלחו התראות.`)

  const draft = { title, body, labels, assignees, milestone }
  return {
    ok: blockers.length === 0,
    blockers, warnings, cloneKey, marker, draft, dropped, linkBackRedacted,
    scrub: scrubbed.removed,
    source: { repo: source.repo, number: source.number, url: source.url },
    targetRepo: target?.repo ?? null,
    sourceStays: true,
    copiesComments: false,
    copiesReporterLink: false,
    notifications: { reporter: 'none' },
    distinction: 'שכפול הוא עבודה מקבילה ב-issue נפרד. הוא אינו כפילות של דיווחים על אותה תקלה (שם כל דיווח שומר reportId ויומן משלו), ואינו סוגר או מסמן את המקור ככפילות.',
    steps: [
      { id: 'create', he: `יצירת issue חדש ב-${target?.repo ?? '?'} עם הטיוטה` },
      { id: 'link-back', he: `תגובה במקור (${source.repo}#${source.number}) עם הקישור לשכפול` },
    ],
    planHash: sha(JSON.stringify({ source: [source.repo, source.number], target: target?.repo, draft })),
  }
}

export const linkBackBody = (plan, created) => (plan.linkBackRedacted
  ? `שוכפל למאגר מוגבל (הפרטים אינם מוצגים כאן). ה-issue הזה נשאר פתוח, וההתקדמות בשכפול נפרדת.\n\n${cloneLinkMarker(plan.cloneKey)}`
  : `שוכפל ל-[Otzaria/${plan.targetRepo}#${created.number}](${created.url}). ה-issue הזה נשאר פתוח, וההתקדמות בשכפול נפרדת.\n\n${cloneLinkMarker(plan.cloneKey)}`)

/**
 * @param {{ plan: ReturnType<typeof buildClonePlan>, github: { createIssue: Function, commentOnIssue: Function, findIssueByMarker: Function, findCommentByMarker: Function }, store: any, now?: () => number, owner?: string }} deps
 */
export async function executeClone({ plan, github, store, now = Date.now, owner = 'proc', shouldAbort }) {
  if (!plan.ok) return { state: 'blocked', blockers: plan.blockers }
  const payload = {
    title: plan.draft.title, body: plan.draft.body, labels: plan.draft.labels, assignees: plan.draft.assignees,
    milestone: plan.draft.milestone?.number ?? null,
  }
  const r = await runSteps({
    store, now, owner, runKey: `clone:${plan.cloneKey}`, kind: 'clone', planHash: plan.planHash, shouldAbort,
    steps: [
      {
        id: 'create',
        perform: () => github.createIssue(plan.targetRepo, payload),
        recover: async () => { const f = await github.findIssueByMarker(plan.targetRepo, plan.marker); return f ? { found: true, result: f } : { found: false } },
      },
      {
        id: 'link-back', dependsOn: ['create'],
        perform: (ctx) => github.commentOnIssue(plan.source.repo, plan.source.number, linkBackBody(plan, ctx.results.create)),
        recover: async () => { const f = await github.findCommentByMarker(plan.source.repo, plan.source.number, cloneLinkMarker(plan.cloneKey)); return f ? { found: true, result: f } : { found: false } },
      },
    ],
  })
  const created = r.results?.create ?? null
  return { ...r, clone: created ? { number: created.number, url: created.url, nodeId: created.nodeId ?? null } : null, linkedBack: Boolean(r.results?.['link-back']) }
}
