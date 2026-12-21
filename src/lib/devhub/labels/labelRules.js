/**
 * סיווג תוויות הארגון לשבע משפחות (מפרט הבעלים §21) — טהור, בלי I/O. כל תווית מסווגת פעם אחת בדיוק.
 *
 *   classification  סיווג: סוג עבודה, תחום, היבט איכות, שאלה, מתאים לתורמים
 *   status          מצב: סיבת סגירה (duplicate / wontfix / invalid), וסטטוס עבודה (אין תוויות כאלה בפועל — ראו statusDerivation.js)
 *   source          מקור: ערוץ הדיווח (from-app / from-forum / auto-report) והסוכן (codex)
 *   platform        פלטפורמה (platform:*)
 *   operational     תפעולית: סימון פנימי של בוט או workflow (flaky-ci, wiki-log, dependencies ...) ובעלות ניתוב (route:*)
 *   security        אבטחה ובקרה: תוויות שמעניקות הרשאה (run-ci, automerge, goldens-approved, ui-baseline, אושר לבדיקה)
 *   priority        עדיפות ומאמץ — מוחזקים כ-Issue Field ארגוני ואין להם תווית (המשפחה נשארת ריקה בכוונה)
 *
 * כללים: שום תווית לא נוצרת, משתנה בשמה, נצבעת מחדש או נמחקת כאן. תווית `protected` נקראת בשמה המדויק על ידי קוד
 * אחר (workflows, בוטים, האתר), ולכן אסור לגעת בה בשום צורה. תווית לא מוכרת לא מנוחשת: family 'classification'
 * מקבלת family 'unknown' ו-known:false (ומוגנת), כדי שיהיה ברור שהיא מחכה לסיווג ידני.
 *
 * "מוגנת" = שם, צבע ומחיקה אסורים. הוספת תיאור עברי מותרת (ובלבד שלא נדרס תיאור עברי קיים) — ראו syncPlan.validateLabelOps.
 *
 * הטבלה מקבילה ל-scripts/lib-label-taxonomy.mjs בסקר הארגון; בדיקה (labelRules.test.mjs) נועלת את ההתאמה בין השתיים.
 */

export const FAMILIES = Object.freeze(['classification', 'status', 'source', 'platform', 'operational', 'security', 'priority'])

export const FAMILY_HE = Object.freeze({
  classification: 'סיווג',
  status: 'מצב',
  source: 'מקור',
  platform: 'פלטפורמה',
  operational: 'תפעולית',
  security: 'אבטחה ובקרה',
  priority: 'עדיפות',
  unknown: 'לא מסווגת',
})

/** משמעות -> משפחה, והיכן מקור האמת של המשמעות */
export const MEANINGS = Object.freeze({
  'work-type': { family: 'classification', sourceOfTruth: 'issue-type' },
  area: { family: 'classification', sourceOfTruth: 'project-field' },
  'quality-aspect': { family: 'classification', sourceOfTruth: 'label' },
  question: { family: 'classification', sourceOfTruth: 'label' },
  'contribution-readiness': { family: 'classification', sourceOfTruth: 'label' },
  resolution: { family: 'status', sourceOfTruth: 'github-state' },
  'workflow-status': { family: 'status', sourceOfTruth: 'project-field' },
  'waiting-for-info': { family: 'status', sourceOfTruth: 'project-field' },
  priority: { family: 'priority', sourceOfTruth: 'issue-field' },
  effort: { family: 'priority', sourceOfTruth: 'issue-field' },
  'creator-kind': { family: 'source', sourceOfTruth: 'project-field' },
  'report-channel': { family: 'source', sourceOfTruth: 'label' },
  platform: { family: 'platform', sourceOfTruth: 'label' },
  'ci-gate': { family: 'security', sourceOfTruth: 'label' },
  'bot-bookkeeping': { family: 'operational', sourceOfTruth: 'label' },
  'routing-owner': { family: 'operational', sourceOfTruth: 'label' },
  'upstream-fork-classification': { family: 'classification', sourceOfTruth: 'label' },
  'upstream-fork-operational': { family: 'operational', sourceOfTruth: 'label' },
})

/**
 * role:
 *   sot                       התווית היא מקור האמת למשמעות שלה
 *   legacy-mirror             מראה לתאימות; מקור האמת במקום אחר (Issue Type, שדה Project, state_reason). לא מסונכרנת
 *   input-signal              קלט למסווג (למשל codex -> מקור=סוכן), לא מקור אמת
 *   operational-untouchable   נקראת בשמה המדויק על ידי קוד אחר
 */
const R = (meaning, role, consumers = [], note) => ({ meaning, role, consumers, ...(note && { note }) })

export const LABEL_RULES = Object.freeze({
  bug: R('work-type', 'legacy-mirror', ['forum-labels allowlist', 'issue templates'], 'Issue Type "Bug" הוא המקור'),
  enhancement: R('work-type', 'legacy-mirror', [], 'מקביל ל-Issue Type "Feature"'),
  suggestion: R('work-type', 'legacy-mirror', ['report bot', 'forum-labels allowlist'], 'מקביל ל-enhancement'),
  documentation: R('area', 'legacy-mirror', [], 'מקביל לתחום "תיעוד"'),
  PDF: R('area', 'legacy-mirror'),
  search: R('area', 'legacy-mirror'),
  'plugin-sdk': R('area', 'legacy-mirror'),
  'pninim-update': R('area', 'legacy-mirror'),
  accessibility: R('quality-aspect', 'sot'),
  performance: R('quality-aspect', 'sot', ['report bot', 'forum-labels allowlist']),
  crash: R('quality-aspect', 'sot', ['report bot', 'forum-labels allowlist']),
  question: R('question', 'sot'),
  'good first issue': R('contribution-readiness', 'sot', ['GitHub contributor pages', 'Project P6', 'claim workflow']),
  'help wanted': R('contribution-readiness', 'sot', ['GitHub contributor pages', 'Project P6', 'claim workflow']),
  duplicate: R('resolution', 'legacy-mirror', ['dedup flow'], 'state_reason=duplicate הוא המקור; close-as-duplicate קורא את התווית'),
  wontfix: R('resolution', 'legacy-mirror', [], 'מקביל ל-state_reason=not_planned'),
  invalid: R('resolution', 'legacy-mirror'),
  codex: R('creator-kind', 'input-signal', ['source-classify'], 'קלט ל"מקור"; אסור לשנות בלי בדיקת צרכנים'),
  'from-app': R('report-channel', 'sot', ['report bot', 'forum-labels allowlist', 'source-classify']),
  'from-forum': R('report-channel', 'sot', ['forum-labels workflow', 'source-classify']),
  'auto-report': R('report-channel', 'sot', ['report bot', 'forum-labels allowlist', 'intake policy']),
  'platform:android': R('platform', 'sot', ['report bot', 'forum-labels allowlist']),
  'platform:ios': R('platform', 'sot', ['report bot', 'forum-labels allowlist']),
  'platform:linux': R('platform', 'sot', ['report bot', 'forum-labels allowlist']),
  'platform:macos': R('platform', 'sot', ['report bot', 'forum-labels allowlist']),
  'platform:windows': R('platform', 'sot', ['report bot', 'forum-labels allowlist']),
  'platform:other': R('platform', 'sot', ['report bot', 'forum-labels allowlist']),
  'run-ci': R('ci-gate', 'operational-untouchable', ['ci_gate.yml', 'pr_labels.yml', 'automerge.yml', 'auto-draft-failed-ci.cjs']),
  automerge: R('ci-gate', 'operational-untouchable', ['automerge.yml']),
  'goldens-approved': R('ci-gate', 'operational-untouchable', ['goldens_guard.yml', 'pr_labels.yml']),
  'ui-baseline': R('ci-gate', 'operational-untouchable', ['ui_baseline_guard.yml', 'pr_labels.yml']),
  'אושר לבדיקה': R('ci-gate', 'operational-untouchable', [], 'התווית היחידה בשם עברי. לא נמצא צרכן בקוד (otzaria, האתר); ServiceReviewAdminCard רק מדפיס את המילים. מוגנת עד אישור מתחזק'),
  'flaky-ci': R('bot-bookkeeping', 'operational-untouchable', ['ci_failure.yml']),
  'wiki-log': R('bot-bookkeeping', 'operational-untouchable', ['wiki-edit-log.yml']),
  'plugin-developer': R('bot-bookkeeping', 'operational-untouchable', ['plugin-developer-label.yml']),
  dependencies: R('bot-bookkeeping', 'operational-untouchable', ['dependabot']),
  javascript: R('bot-bookkeeping', 'operational-untouchable', ['dependabot']),
  github_actions: R('bot-bookkeeping', 'operational-untouchable', ['dependabot']),
  'skip-changelog-check': R('bot-bookkeeping', 'operational-untouchable', ['upstream ecosystem changelog check']),
  'type-infra': R('upstream-fork-classification', 'sot', [], 'תווית של fork (tools, labs); לא של הארגון'),
  'triage-engine': R('upstream-fork-operational', 'sot', [], 'תווית של fork'),
})

const PREFIX_RULES = Object.freeze([
  // החלטת בעלים (7.12.2026): בעלות ניתוב = תווית route:<queue>, מסונכרנת עם קובץ ההגדרות של הניתוב. אסורה לשינוי שם, ולא נגזרת לסטטוס
  { re: /^route:[A-Za-z0-9][A-Za-z0-9._-]*$/, rule: R('routing-owner', 'operational-untouchable', ['routing config', 'work hub triage queues'], 'בעלות ניתוב (route:<queue>); מקור האמת: קובץ הגדרות הניתוב; אינה סטטוס') },
  { re: /^package:/, rule: R('upstream-fork-classification', 'sot', [], 'תוויות חבילה של fork (flutter/packages)') },
  { re: /^p: /, rule: R('upstream-fork-classification', 'sot', [], 'תוויות חבילה של fork (flutter/packages)') },
])

/**
 * שמות שאסור לגעת בהם בכל מקרה (שם, תיאור, צבע, מחיקה) — מפרט §21 במפורש, וגם כל מה שהסריקה מצאה בקוד.
 * מעבר לרשימה זו, כל תווית עם role=operational-untouchable מוגנת.
 */
export const EXPLICITLY_PROTECTED = Object.freeze(['run-ci', 'automerge', 'goldens-approved', 'ui-baseline', 'flaky-ci'])

/** תוויות שנכתבות בשמן המדויק ע"י בוטים וחייבות להישאר באנגלית ובשמן (allowlist הפורום ובוט הדיווחים) */
export const BOT_WRITTEN = Object.freeze(['from-app', 'from-forum', 'auto-report', 'bug', 'crash', 'performance', 'suggestion',
  'platform:windows', 'platform:macos', 'platform:linux', 'platform:android', 'platform:ios', 'platform:other'])

/**
 * @param {string} name
 * @returns {{ name:string, known:boolean, family:string, meaning:string, role:string, sourceOfTruth:string, protected:boolean, consumers:string[], note?:string }}
 */
export function classifyLabelFamily(name) {
  const normalized = String(name ?? '').toLowerCase()
  const key = Object.keys(LABEL_RULES).find((label) => label.toLowerCase() === normalized)
  const rule = (key ? LABEL_RULES[key] : null) ?? PREFIX_RULES.find((p) => p.re.test(normalized))?.rule
  if (!rule) {
    // תווית שלא מוכרת (למשל חדשה שמתחזק יצר) מוגנת כברירת מחדל: לא נוגעים בה עד שמסווגים אותה ידנית
    return { name, known: false, family: 'unknown', meaning: 'unclassified', role: 'unreviewed', sourceOfTruth: 'label', protected: true, consumers: [], note: 'אין כלל: לבדוק צרכנים ולסווג ידנית לפני כל שימוש' }
  }
  const m = MEANINGS[rule.meaning]
  return {
    name, known: true, family: m.family, meaning: rule.meaning, role: rule.role, sourceOfTruth: m.sourceOfTruth,
    protected: rule.role === 'operational-untouchable' || EXPLICITLY_PROTECTED.includes(normalized) || BOT_WRITTEN.includes(normalized),
    consumers: [...rule.consumers], ...(rule.note && { note: rule.note }),
  }
}

/** תווית מוגנת: לא משנים שם, תיאור, צבע ולא מוחקים */
export const isProtectedLabel = (name) => classifyLabelFamily(name).protected
