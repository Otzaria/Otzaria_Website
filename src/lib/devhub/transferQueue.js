/**
 * תור העברת issues למאגר אחר — תצוגת קריאה בלבד (אין כאן שום פעולה: ההעברה נעשית ידנית ב-GitHub).
 *
 * מקור ההמלצות: קובץ הצעות מסקר הארגון (src/data/developers/transfer-proposals.json, מתוארך).
 * כשיש חיבור ל-GitHub — המצב החי של כל issue (פתוח? כבר הועבר? תוויות, assignee, milestone, PR מקושרים)
 * מחליף את הצילום, וההשלכות מחושבות ממנו. בלי חיבור — הצילום מוצג כפי שהוא, מסומן בתאריך שלו.
 *
 * דיווח מהתוכנה (from-app / auto-report) חסום להעברה עד שתיקון ההעברה באתר (Otzaria_Website#322 —
 * מעקב אחרי issue שהועבר, במקום לסמן אותו כסגור) ימוזג, ייפרס ויאומת בפועל. עד אז ה-webhook רואה את
 * ההעברה כסגירה, והמדווח מקבל הודעה שגויה. DEVELOPER_HUB_TRANSFER_FIX_DEPLOYED=1 מסיר את החסימה בתצוגה.
 */
import { visibleQueueReference } from './queueReferences.js'

const KEEP_LABELS = new Set(['from-app', 'from-forum', 'auto-report', 'bug', 'enhancement', 'documentation'])
const FROM_APP_LABELS = ['from-app', 'auto-report']
const BATCH = 25

export const TRANSFER_FIX_PR = 'https://github.com/Otzaria/Otzaria_Website/pull/322'

export function isTransferFixDeployed(env = process.env) {
  return ['1', 'true'].includes(String(env.DEVELOPER_HUB_TRANSFER_FIX_DEPLOYED || '').toLowerCase())
}

/**
 * ההשלכות של העברת issue (מועבר מ-scripts/37-build-phase4-queues.mjs, implications).
 * @param {{ fromApp:boolean, assignees:string[], milestone:string, linkedPrs:{state:string}[], labels:string[], issueType?:string|null }} issue
 * @param {string} target
 * @param {{ transferFixDeployed?: boolean }} [opts]
 */
export function transferImplications(issue, target, { transferFixDeployed = false } = {}) {
  const out = []
  if (issue.fromApp && !transferFixDeployed) out.push('דיווח מהתוכנה: אסור להעביר לפני מיזוג, פריסה ואימות חי של תיקון ההעברה באתר (Otzaria_Website#322)')
  if (issue.assignees?.length) out.push('יש assignee: העברה שומרת אותו רק אם יש לו גישה ליעד')
  if (issue.milestone) out.push(`milestone "${issue.milestone}" לא עובר למאגר אחר`)
  if (issue.linkedPrs?.some((p) => p.state === 'OPEN')) out.push('יש PR פתוח מקושר: מילת סגירה ב-PR לא תסגור issue שעבר למאגר אחר')
  const lost = (issue.labels || []).filter((l) => !KEEP_LABELS.has(l))
  if (lost.length) out.push(`תוויות שאולי לא קיימות ביעד: ${lost.join(', ')}`)
  if (issue.issueType) out.push(`Issue Type "${issue.issueType}" נשמר רק אם קיים ביעד (סוגים ברמת הארגון)`)
  if (target === 'otzaria-library') out.push('ב-otzaria-library התיקון הוא בנתונים: כדאי לציין את שם הספר והמקום המדויק')
  return out
}

/** "otzaria#4132(MERGED)" מהצילום → {repo, number, state} */
export function parseLinkedPr(s) {
  const m = /^([\w.-]+)#(\d+)\((\w+)\)$/.exec(String(s))
  return m ? { repo: m[1], number: Number(m[2]), state: m[3] } : null
}

const ISSUE_FIELDS = `number title url state stateReason repository{name owner{login}}
 assignees(first:10){nodes{login}} milestone{title} labels(first:30){nodes{name}} issueType{name}
 timelineItems(first:40,itemTypes:[CROSS_REFERENCED_EVENT,CONNECTED_EVENT]){nodes{__typename
  ... on CrossReferencedEvent{source{... on PullRequest{number state repository{name owner{login}}}}}
  ... on ConnectedEvent{subject{... on PullRequest{number state repository{name owner{login}}}}}}}`

/** המצב החי של issues במאגר המקור, באצוות (GraphQL, קריאה בלבד). issue שלא נמצא — null */
export async function fetchLiveIssues(github, org, repo, numbers, { access } = {}) {
  const out = new Map()
  for (let i = 0; i < numbers.length; i += BATCH) {
    const chunk = numbers.slice(i, i + BATCH)
    const query = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){${chunk.map((n) => `i${n}:issue(number:${n}){${ISSUE_FIELDS}}`).join(' ')}}}`
    const data = await github.graphql(query, { owner: org, name: repo })
    for (const n of chunk) {
      const issue = data?.repository?.[`i${n}`]
      if (!issue || !(await visibleQueueReference(issue, { access, org }))) { out.set(n, null); continue }
      const nodes = issue.timelineItems?.nodes || []
      const visible = await Promise.all(nodes.map((t) => visibleQueueReference(t.source || t.subject, { access, org })))
      out.set(n, { ...issue, timelineItems: { ...issue.timelineItems, nodes: nodes.filter((_, j) => visible[j]) } })
    }
  }
  return out
}

function liveShape(issue) {
  const prs = new Map()
  for (const node of issue.timelineItems?.nodes || []) {
    const pr = node.source || node.subject
    if (pr?.number && pr.repository) prs.set(`${pr.repository.name}#${pr.number}`, { repo: pr.repository.name, number: pr.number, state: pr.state })
  }
  const labels = (issue.labels?.nodes || []).map((l) => l.name)
  return {
    title: issue.title,
    liveNumber: issue.number,
    url: issue.url,
    state: issue.state,
    repo: issue.repository?.name ?? null,
    labels,
    assignees: (issue.assignees?.nodes || []).map((a) => a.login),
    milestone: issue.milestone?.title || '',
    issueType: issue.issueType?.name || null,
    linkedPrs: [...prs.values()],
    fromApp: labels.some((l) => FROM_APP_LABELS.includes(l)),
  }
}

/**
 * שורות התור.
 * @param {{ proposals: object[], sourceRepo: string, org: string, live?: Map<number, object|null>|null, transferFixDeployed?: boolean }} opts
 * live — מפת המצב החי (fetchLiveIssues), או null כשאין חיבור ל-GitHub.
 * status: open (ממתין להחלטה) | closed (נסגר — לא רלוונטי) | transferred (כבר במאגר אחר) | missing (לא נמצא) | snapshot (אין מצב חי)
 */
export function buildTransferRows({ proposals, sourceRepo, org, live = null, transferFixDeployed = false }) {
  return proposals.map((p) => {
    const snap = {
      title: p.title,
      url: `https://github.com/${org}/${sourceRepo}/issues/${p.number}`,
      labels: p.snapshot?.labels || [],
      assignees: p.snapshot?.assignees || [],
      milestone: p.snapshot?.milestone || '',
      issueType: null,
      linkedPrs: (p.snapshot?.linkedPrs || []).map(parseLinkedPr).filter(Boolean),
      fromApp: p.fromApp,
    }
    let status = 'snapshot'
    let data = snap
    if (live) {
      const issue = live.get(p.number)
      if (!issue) status = 'missing'
      else {
        data = { ...snap, ...liveShape(issue) }
        status = data.repo && data.repo.toLowerCase() !== sourceRepo.toLowerCase() ? 'transferred' : issue.state === 'OPEN' ? 'open' : 'closed'
      }
    }
    const blocked = data.fromApp && !transferFixDeployed
    return {
      number: p.number,
      repo: sourceRepo,
      targetRepo: p.targetRepo,
      alternatives: p.alternatives || [],
      confidence: p.confidence,
      rationale: p.rationale,
      status,
      live: Boolean(live),
      blocked,
      ...data,
      implications: transferImplications(data, p.targetRepo, { transferFixDeployed }),
    }
  })
}
