/**
 * הגדרות הפעולות של אזור המפתחים — טהור: אימות קלט, הערך הנוכחי, הערך הרצוי, והתוכנית (רשימת הכתיבות
 * המדויקות ל-GitHub או לרשומת הדיווח באתר). אין כאן שום רשת: הקריאה והכתיבה ב-github.js, והתזמור ב-handler.js.
 *
 * כל פעולה כותבת למקור האמת שלה, בלי מסד משימות מקביל:
 *   שדות לוח העבודה (Status, תחום) → updateProjectV2ItemFieldValue (ואם ה-issue עוד לא בלוח — addProjectV2ItemById)
 *   עדיפות → setIssueFieldValue (שדה ה-issue של הארגון)
 *   תוויות / שיוך → REST של ה-issue;  העברה → transferIssue
 *   דחיית המלצת סיווג → תגובה ב-issue (תיעוד ההחלטה במקום שבו היא נראית)
 *   קישור דיווח ל-issue קיים → רשומת הדיווח באתר (AppReport — האתר הוא מקור האמת שלה), באותם שדות שבהם
 *   הבדיקה האוטומטית מקשרת דיווח (triage-decision.js)
 *
 * permission — ההרשאה המינימלית ב-GitHub של החשבון המקושר של המבצע, במאגר היעד (ובהעברה — גם במאגר היעד החדש).
 */
import { GITHUB_LOGIN_RE } from '../devhub/visibility.js'
import {
  AREA_FIELD, EFFORT_FIELD_ID, EFFORT_OPTION_IDS, EFFORT_VALUES, ISSUE_TYPES, PRIORITIES, PRIORITY_FIELD_ID, PRIORITY_OPTION_IDS,
  PROJECT_AREAS, PROJECT_STATUSES, STATUS_FIELD, STATUS_READY,
} from '../devhub/projectFields.js'

const REPO_RE = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/
// '.' and '..' are path segments: inside DELETE .../labels/<name> they would address another endpoint.
const LABEL_RE = /^(?!\.{1,2}$)[^\u0000-\u001f,]{1,50}$/
// Labels owned by automation. The transfer gate (gate.js) depends on them to recognise an app report, so the site never edits them.
export const PROTECTED_LABELS = Object.freeze(['from-app', 'auto-report'])
const isProtectedLabel = (l) => PROTECTED_LABELS.includes(String(l).trim().toLowerCase())
const REPORT_ID_RE = /^[A-Za-z0-9-]{1,80}$/
const MAX_LABELS = 10
const IN_PROJECT = 'in-project'
const REFERENCE_RE = /^([A-Za-z0-9._-]{1,100})#([1-9][0-9]{0,9})$/
const validNumber = (n) => typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 2147483647
const validLabels = (list) => Array.isArray(list) && list.length <= 100 && list.every((s) => typeof s === 'string' && LABEL_RE.test(s))

const sortedSet = (list) => [...new Set((list || []).map(String))].sort()
const sameList = (a, b) => JSON.stringify(sortedSet(a)) === JSON.stringify(sortedSet(b))

/** אימות משותף: מאגר, מספר issue ו-expected (חובה — לזיהוי שינוי בידי מישהו אחר) */
function baseInput(input) {
  const repo = typeof input?.repo === 'string' ? input.repo : ''
  const number = input?.number
  if (!REPO_RE.test(repo)) return { error: 'מאגר לא תקין' }
  if (!validNumber(number)) return { error: 'מספר issue לא תקין' }
  if (!input || !('expected' in input)) return { error: 'חסר הערך הנוכחי שהוצג (expected) — נדרש כדי לזהות שינוי בידי מישהו אחר' }
  return { repo, number, expected: input.expected ?? null }
}

/** צעדי כתיבה לשדה בחירה של לוח העבודה */
function projectFieldSteps(state, project, fieldName, value) {
  const field = project?.fields?.[fieldName]
  const optionId = field?.options?.[value]
  if (!project?.projectId || !field?.id || !optionId) throw Object.assign(new Error(`project field ${fieldName}/${value} not found`), { code: 'project_meta' })
  const steps = []
  if (!state.projectItemId) {
    steps.push({
      kind: 'graphql', id: 'add-item', description: 'הוספת ה-issue ללוח העבודה',
      query: 'mutation($projectId:ID!,$contentId:ID!){addProjectV2ItemById(input:{projectId:$projectId,contentId:$contentId}){item{id}}}',
      variables: { projectId: project.projectId, contentId: state.issueId },
    })
  }
  steps.push({
    kind: 'graphql', description: `${fieldName} ← ${value}`,
    query: 'mutation($projectId:ID!,$itemId:ID!,$fieldId:ID!,$optionId:String!){updateProjectV2ItemFieldValue(input:{projectId:$projectId,itemId:$itemId,fieldId:$fieldId,value:{singleSelectOptionId:$optionId}}){projectV2Item{id}}}',
    variables: { projectId: project.projectId, itemId: state.projectItemId || { fromStep: 'add-item', path: 'addProjectV2ItemById.item.id' }, fieldId: field.id, optionId },
  })
  return steps
}

const issuePath = (org, repo, number) => `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/issues/${number}`

function selectAction({ id, label, field, options, stateKey }) {
  return {
    id, label, permission: 'triage', target: 'issue',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      const value = typeof input.value === 'string' ? input.value : ''
      if (b.expected !== null && (typeof b.expected !== 'string' || !options.includes(b.expected))) return { error: 'הערך הנוכחי אינו תקין' }
      if (!options.includes(value)) return { error: `ערך לא מוכר: ${value}` }
      return { ...b, value }
    },
    current: (state) => state[stateKey] ?? null,
    desired: (v) => v.value,
    same: (a, b) => a === b,
    plan: (state, v, ctx) => projectFieldSteps(state, ctx.project, field, v.value),
  }
}

export const ACTIONS = Object.freeze({
  'set-area': selectAction({ id: 'set-area', label: 'שינוי תחום', field: AREA_FIELD, options: PROJECT_AREAS, stateKey: 'area' }),
  'set-status': selectAction({ id: 'set-status', label: 'שינוי Status בלוח העבודה', field: STATUS_FIELD, options: PROJECT_STATUSES, stateKey: 'status' }),

  'set-priority': {
    id: 'set-priority', label: 'שינוי עדיפות', permission: 'triage', target: 'issue',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      const value = typeof input.value === 'string' ? input.value : ''
      if (b.expected !== null && !PRIORITIES.some((p) => p.value === b.expected)) return { error: 'העדיפות הנוכחית אינה תקינה' }
      if (!PRIORITIES.some((p) => p.value === value)) return { error: `עדיפות לא מוכרת: ${value}` }
      return { ...b, value }
    },
    current: (state) => state.priority ?? null,
    desired: (v) => v.value,
    same: (a, b) => a === b,
    plan: (state, v) => [{
      kind: 'graphql', description: `עדיפות ← ${v.value}`,
      query: 'mutation($issueId:ID!,$fieldId:ID!,$optionId:ID!){setIssueFieldValue(input:{issueId:$issueId,issueFields:[{fieldId:$fieldId,singleSelectOptionId:$optionId}]}){issue{id}}}',
      variables: { issueId: state.issueId, fieldId: PRIORITY_FIELD_ID, optionId: PRIORITY_OPTION_IDS[v.value] },
    }],
  },

  'set-labels': {
    id: 'set-labels', label: 'שינוי תוויות', permission: 'triage', target: 'issue',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      if (!validLabels(input.add ?? []) || !validLabels(input.remove ?? []) || !validLabels(b.expected)) return { error: 'התוויות צריכות להיות רשימות של שמות תקינים' }
      const add = sortedSet(input.add)
      const remove = sortedSet(input.remove)
      if (!add.length && !remove.length) return { error: 'לא נבחרה תווית להוספה או להסרה' }
      if (add.length + remove.length > MAX_LABELS) return { error: `עד ${MAX_LABELS} תוויות בפעולה אחת` }
      if (![...add, ...remove].every((l) => LABEL_RE.test(l))) return { error: 'שם תווית לא תקין' }
      if (add.some((l) => remove.includes(l))) return { error: 'אותה תווית גם להוספה וגם להסרה' }
      if ([...add, ...remove].some(isProtectedLabel)) return { error: 'תוויות מערכת (from-app, auto-report) אינן ניתנות לשינוי מהאתר' }
      if (!Array.isArray(b.expected)) return { error: 'expected צריך להיות רשימת התוויות שהוצגה' }
      return { ...b, add, remove }
    },
    current: (state) => sortedSet(state.labels),
    desired: (v, state) => sortedSet([...(state.labels || []).filter((l) => !v.remove.includes(l)), ...v.add]),
    same: sameList,
    plan(state, v, ctx) {
      const steps = []
      const add = v.add.filter((l) => !state.labels.includes(l))
      if (add.length) steps.push({ kind: 'rest', method: 'POST', path: `${issuePath(ctx.org, v.repo, v.number)}/labels`, body: { labels: add }, description: `הוספת תוויות: ${add.join(', ')}` })
      for (const l of v.remove.filter((x) => state.labels.includes(x))) {
        steps.push({ kind: 'rest', method: 'DELETE', path: `${issuePath(ctx.org, v.repo, v.number)}/labels/${encodeURIComponent(l)}`, description: `הסרת התווית ${l}` })
      }
      return steps
    },
  },

  assign: {
    id: 'assign', label: 'שיוך למפתח', permission: 'triage', target: 'issue',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      const assignee = typeof input.assignee === 'string' ? input.assignee : ''
      if (!GITHUB_LOGIN_RE.test(assignee)) return { error: 'שם משתמש GitHub לא תקין' }
      if (!Array.isArray(b.expected) || b.expected.length > 100 || !b.expected.every((s) => typeof s === 'string' && GITHUB_LOGIN_RE.test(s))) return { error: 'expected צריך להיות רשימת המשויכים שהוצגה' }
      return { ...b, assignee }
    },
    current: (state) => sortedSet(state.assignees),
    desired: (v, state) => sortedSet([...(state.assignees || []), v.assignee]),
    same: (a, b) => sameList(a.map((x) => x.toLowerCase()), b.map((x) => x.toLowerCase())),
    plan: (_state, v, ctx) => [{ kind: 'rest', method: 'POST', path: `${issuePath(ctx.org, v.repo, v.number)}/assignees`, body: { assignees: [v.assignee] }, verifyAssignee: v.assignee, description: `שיוך ל-${v.assignee}` }],
  },

  unassign: {
    id: 'unassign', label: 'שחרור משימה (הסרת שיוך)', permission: 'triage', target: 'issue',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      const assignee = typeof input.assignee === 'string' ? input.assignee : ''
      if (!GITHUB_LOGIN_RE.test(assignee)) return { error: 'שם משתמש GitHub לא תקין' }
      if (!Array.isArray(b.expected) || b.expected.length > 100 || !b.expected.every((s) => typeof s === 'string' && GITHUB_LOGIN_RE.test(s))) return { error: 'expected צריך להיות רשימת המשויכים שהוצגה' }
      return { ...b, assignee }
    },
    current: (state) => sortedSet(state.assignees),
    desired: (v, state) => sortedSet((state.assignees || []).filter((a) => a.toLowerCase() !== v.assignee.toLowerCase())),
    same: (a, b) => sameList(a.map((x) => x.toLowerCase()), b.map((x) => x.toLowerCase())),
    plan: (_state, v, ctx) => [{ kind: 'rest', method: 'DELETE', path: `${issuePath(ctx.org, v.repo, v.number)}/assignees`, body: { assignees: [v.assignee] }, description: `הסרת השיוך של ${v.assignee}` }],
  },

  'set-effort': {
    id: 'set-effort', label: 'שינוי Effort', permission: 'triage', target: 'issue',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      const value = typeof input.value === 'string' ? input.value : ''
      if (b.expected !== null && !EFFORT_VALUES.includes(b.expected)) return { error: 'ה-Effort הנוכחי אינו תקין' }
      if (!EFFORT_VALUES.includes(value)) return { error: `Effort לא מוכר: ${value}` }
      return { ...b, value }
    },
    current: (state) => state.effort ?? null,
    desired: (v) => v.value,
    same: (a, b) => a === b,
    // The option ID comes from fresh GitHub Issue Field metadata; absent metadata fails closed.
    plan(state, v, ctx) {
      const optionId = ctx?.effortOptions?.[v.value] || EFFORT_OPTION_IDS[v.value]
      if (!EFFORT_FIELD_ID || !optionId) throw Object.assign(new Error('effort option ids not configured'), { code: 'effort_meta' })
      return [{
        kind: 'graphql', description: `Effort ← ${v.value}`,
        query: 'mutation($issueId:ID!,$fieldId:ID!,$optionId:ID!){setIssueFieldValue(input:{issueId:$issueId,issueFields:[{fieldId:$fieldId,singleSelectOptionId:$optionId}]}){issue{id}}}',
        variables: { issueId: state.issueId, fieldId: EFFORT_FIELD_ID, optionId },
      }]
    },
  },

  'set-issue-type': {
    id: 'set-issue-type', label: 'שינוי סוג', permission: 'triage', target: 'issue',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      const value = typeof input.value === 'string' ? input.value : ''
      if (b.expected !== null && !ISSUE_TYPES.includes(b.expected)) return { error: 'הסוג הנוכחי אינו תקין' }
      if (!ISSUE_TYPES.includes(value)) return { error: `סוג לא מוכר: ${value}` }
      return { ...b, value }
    },
    current: (state) => state.issueType ?? null,
    desired: (v) => v.value,
    same: (a, b) => a === b,
    plan: (_state, v, ctx) => [{ kind: 'rest', method: 'PATCH', path: issuePath(ctx.org, v.repo, v.number), body: { type: v.value }, description: `סוג ← ${v.value}` }],
  },

  'set-milestone': {
    id: 'set-milestone', label: 'שינוי גרסת יעד (Milestone)', permission: 'triage', target: 'issue',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      const value = input.value ?? null
      if (b.expected !== null && !validNumber(b.expected)) return { error: 'מספר ה-Milestone הנוכחי אינו תקין' }
      if (value !== null && !validNumber(value)) return { error: 'מספר Milestone לא תקין' }
      return { ...b, value }
    },
    current: (state) => state.milestoneNumber ?? null,
    desired: (v) => v.value,
    same: (a, b) => a === b,
    plan: (_state, v, ctx) => [{
      kind: 'rest', method: 'PATCH', path: issuePath(ctx.org, v.repo, v.number), body: { milestone: v.value },
      description: v.value === null ? 'הסרת גרסת היעד' : `גרסת יעד ← ${v.value}`,
    }],
  },

  'add-to-project': {
    id: 'add-to-project', label: 'שיוך ללוח העבודה', permission: 'triage', target: 'issue',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      if (b.expected !== null && b.expected !== IN_PROJECT) return { error: 'הערך הנוכחי אינו תקין' }
      return b
    },
    current: (state) => (state.projectItemId ? IN_PROJECT : null),
    desired: () => IN_PROJECT,
    same: (a, b) => a === b,
    plan(state, _v, ctx) {
      if (!ctx.project?.projectId) throw Object.assign(new Error('project meta missing'), { code: 'project_meta' })
      return [{
        kind: 'graphql', description: 'הוספת ה-issue ללוח העבודה',
        query: 'mutation($projectId:ID!,$contentId:ID!){addProjectV2ItemById(input:{projectId:$projectId,contentId:$contentId}){item{id}}}',
        variables: { projectId: ctx.project.projectId, contentId: state.issueId },
      }]
    },
  },

  // תגובה לפריט קיים, מזהה יציב מונע כתיבה למשימה אחרת אחרי העברה.
  'add-comment': {
    id: 'add-comment', label: 'פרסום תגובה', permission: 'triage', target: 'issue',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      const kind = input.kind
      const value = typeof input.value === 'string' ? input.value.trim() : ''
      if (!['issue', 'pr'].includes(kind) || !value || value.length > 5000 ||
          typeof b.expected !== 'string' || !/^[A-Za-z0-9_+/=:-]{1,200}$/.test(b.expected)) return { error: 'נדרשים סוג הפריט, מזהה הפריט ותוכן תגובה עד 5,000 תווים' }
      return { ...b, kind, value }
    },
    current: (state) => state.issueId,
    desired: (v) => v.value,
    compareExpected: (expected, current) => expected === current,
    same: () => false, // additive; the request key, not text equality, prevents duplicate comments
    plan: (_state, v, ctx) => [{
      kind: 'rest', method: 'POST', path: `${issuePath(ctx.org, v.repo, v.number)}/comments`,
      description: 'פרסום תגובה', body: { body: `תגובה באמצעות מרכז העבודה (\`${ctx.actorLogin}\`):\n\n${v.value}` },
    }],
  },

  'link-reference': {
    id: 'link-reference', label: 'קישור ל-PR או ל-issue אחר', permission: 'triage', target: 'issue',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      const reference = typeof input.reference === 'string' ? input.reference.trim() : ''
      const m = REFERENCE_RE.exec(reference)
      if (!m) return { error: 'הפניה צריכה להיות בצורה מאגר#מספר' }
      if (b.expected !== null) return { error: 'expected לקישור צריך להיות null' }
      if (m[1].toLowerCase() === b.repo.toLowerCase() && Number(m[2]) === b.number) return { error: 'אי אפשר לקשר issue לעצמו' }
      return { ...b, reference }
    },
    current: () => null,
    desired: (v) => v.reference,
    same: (a, b) => a === b,
    plan: (_state, v, ctx) => [{
      kind: 'rest', method: 'POST', path: `${issuePath(ctx.org, v.repo, v.number)}/comments`, description: `הוספת קישור ל-${v.reference}`,
      body: { body: `קישור: ${ctx.org}/${v.reference} — נוסף דרך אזור המפתחים באתר, בידי @${ctx.actorLogin}.` },
    }],
  },

  'triage-decision': {
    id: 'triage-decision', label: 'אישור או דחייה של המלצת סיווג', permission: 'triage', target: 'issue',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      const decision = input.decision
      const area = String(input.recommendedArea || '')
      if (!['accept', 'reject'].includes(decision)) return { error: 'החלטה לא מוכרת (accept / reject)' }
      if (!PROJECT_AREAS.includes(area)) return { error: `תחום מומלץ לא מוכר: ${area}` }
      if (b.expected !== null && (typeof b.expected !== 'object' || Array.isArray(b.expected) || (b.expected.area != null && !PROJECT_AREAS.includes(b.expected.area)) || (b.expected.status != null && !PROJECT_STATUSES.includes(b.expected.status)))) return { error: 'expected צריך להיות {area, status} שהוצגו' }
      return { ...b, decision, area }
    },
    current: (state) => ({ area: state.area ?? null, status: state.status ?? null }),
    // דחייה לא משנה שדות — תמיד נכתבת (כתגובה); אישור — תחום + "מוכן לטיפול"
    desired: (v, state) => (v.decision === 'accept' ? { area: v.area, status: STATUS_READY } : { area: state.area ?? null, status: state.status ?? null, rejected: true }),
    same: (a, b) => !b.rejected && a.area === b.area && a.status === b.status,
    compareExpected: (expected, current) => (expected?.area ?? null) === current.area && (expected?.status ?? null) === current.status,
    plan(state, v, ctx) {
      if (v.decision === 'accept') {
        return [
          ...projectFieldSteps(state, ctx.project, AREA_FIELD, v.area),
          ...projectFieldSteps({ ...state, projectItemId: state.projectItemId }, ctx.project, STATUS_FIELD, STATUS_READY).filter((s) => s.id !== 'add-item'),
        ]
      }
      return [{
        kind: 'rest', method: 'POST', path: `${issuePath(ctx.org, v.repo, v.number)}/comments`, description: 'תיעוד הדחייה כתגובה ב-issue',
        body: { body: `המלצת הסיווג (תחום: ${v.area}) נדחתה דרך אזור המפתחים באתר, בידי @${ctx.actorLogin}. הסיווג נשאר פתוח להחלטה.` },
      }]
    },
  },

  'approve-transfer': {
    id: 'approve-transfer', label: 'אישור העברה למאגר אחר', permission: 'write', target: 'issue', secondRepo: 'targetRepo',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      const targetRepo = typeof input.targetRepo === 'string' ? input.targetRepo : ''
      if (typeof b.expected !== 'string' || !REPO_RE.test(b.expected)) return { error: 'מאגר המקור הצפוי אינו תקין' }
      if (!REPO_RE.test(targetRepo)) return { error: 'מאגר יעד לא תקין' }
      if (targetRepo.toLowerCase() === b.repo.toLowerCase()) return { error: 'מאגר היעד זהה למאגר המקור' }
      return { ...b, targetRepo }
    },
    current: (state) => state.repo,
    desired: (v) => v.targetRepo,
    same: (a, b) => String(a).toLowerCase() === String(b).toLowerCase(),
    plan: (state, v) => [{
      kind: 'graphql', description: `העברה ל-${v.targetRepo}`,
      query: 'mutation($issueId:ID!,$repositoryId:ID!){transferIssue(input:{issueId:$issueId,repositoryId:$repositoryId}){issue{url}}}',
      variables: { issueId: state.issueId, repositoryId: state.targetRepositoryId },
    }],
  },

  'link-report': {
    id: 'link-report', label: 'קישור דיווח מהתוכנה ל-issue קיים', permission: 'triage', target: 'report',
    validate(input) {
      const reportId = typeof input?.reportId === 'string' ? input.reportId : ''
      const number = input?.number
      if (!REPORT_ID_RE.test(reportId)) return { error: 'מזהה דיווח לא תקין' }
      if (!validNumber(number)) return { error: 'מספר issue לא תקין' }
      if (!input || !('expected' in input)) return { error: 'חסר הערך הנוכחי שהוצג (expected)' }
      if (input.expected != null && !validNumber(input.expected)) return { error: 'מספר ה-issue הנוכחי אינו תקין' }
      return { reportId, number, expected: input.expected ?? null }
    },
    current: (state) => state.issueNumber ?? null,
    desired: (v) => v.number,
    same: (a, b) => a === b,
    plan: (state, v) => [{
      kind: 'site', op: 'link-report', description: `קישור הדיווח ל-${state.repo}#${v.number}`,
      reportId: v.reportId, issueNumber: v.number, issueUrl: `https://github.com/${state.repo}/issues/${v.number}`,
    }],
  },
})

export const ACTION_IDS = Object.freeze(Object.keys(ACTIONS))

const LEVELS = ['read', 'triage', 'write', 'maintain', 'admin']
/** האם הרשאת GitHub (role_name / permission) מספיקה לרמה הנדרשת */
export function permissionAtLeast(have, need) {
  const h = LEVELS.indexOf(String(have || '').toLowerCase())
  const n = LEVELS.indexOf(need)
  return h !== -1 && n !== -1 && h >= n
}
