/**
 * כללי הכינויים הכלליים (טבלת AliasRules בפורק): כינויים שנגזרים מכותרת הספר.
 *
 * העתק של scripts/alias_rules.py בפורק (DATABASE_STRUCTURE.md, "Alias rules"), שהוא המימוש המחייב;
 * data/alias_rules_cases.tsv שם הוא קובץ הבדיקה המשותף לאפליקציה ולאתר. הכותרות והכללים בצורת
 * normalizeForFindRefMatch של התוכנה (aliasKey כאן).
 */
import { aliasKey, conflictingTitle } from './normalize.js'

export const MAX_VARIANTS = 32

/** הסוגים המוכרים, בסדר התצוגה. סוג אחר נשמר בפורק אך אינו מוחל (תאימות קדימה). */
export const RULE_KINDS = ['collective', 'section', 'novellae_prefix', 'phrase', 'after_al', 'category']

/** סוגים שהתוכנה מחילה לפי נתוני הספרייה (קטגוריות), ולכן כאן אין להם כינויים. */
export const APP_ONLY_KINDS = new Set(['category'])

/** שם והסבר לכל סוג, לדף ולגוף ה-PR. */
export const RULE_KIND_INFO = {
  collective: {
    label: 'שם כולל לסדרה',
    help: 'כותרת שמתחילה במילים האלה (ויש אחריהן עוד מילים) מקבלת כינוי שבו הן מוחלפות בשם הכולל: "רמבם על משנה ברכות" ← "פירוש המשניות ברכות".',
  },
  section: {
    label: 'קיצור של מסכת או חלק',
    help: 'כותרת שמסתיימת ב"על X" או ב"על מסכת X" מקבלת כינוי: שם החיבור שלפני "על" ואחריו הקיצור: "ריטבא על ראש השנה" ← "ריטבא רה".',
  },
  novellae_prefix: {
    label: 'מילת פתיחה שאפשר להשמיט',
    help: 'מילה אחת בתחילת שם החיבור בכינוי של "קיצור של מסכת או חלק": הכינוי נוצר גם בלעדיה: "חידושי רמבן על בבא מציעא" ← "רמבן במ".',
  },
  phrase: {
    label: 'צירוף בכתיב מקוצר',
    help: 'המילים האלה, בכל מקום בכותרת, נכתבות גם בחלופה: "תוספות" ← "תוס", "רבי עקיבא איגר" ← "רעקא".',
  },
  after_al: {
    label: 'צירוף אחרי "על"',
    help: 'כמו צירוף בכתיב מקוצר, אבל רק מיד אחרי המילה "על" (הספר שעליו נכתב הפירוש). חלופה ריקה משמיטה את הצירוף, ובתנאי שיש אחריו מילים: "X על משנה תורה הלכות Y" ← "X על Y".',
  },
  category: {
    label: 'קידומת לספרי יסוד בקטגוריה',
    help: 'ספר יסוד בקטגוריה הראשית הזו בספרייה מקבל כינוי: החלופה ואחריה שם הספר, בלי שם הקטגוריה בתחילתו: "משנה ברכות" ← "משניות ברכות", "ברכות" (תלמוד בבלי) ← "תלמוד ברכות". התוכנה מחילה את הכלל לפי הקטגוריות שבספרייה, ולכן בדף הזה הוא אינו מוסיף כינויים.',
  },
}

/** תיאור קצר של כלל, למשל "תוספות ← תוס". */
export function describeRule({ kind, pattern, replacement }) {
  if (kind === 'novellae_prefix') return `${pattern} (מושמטת)`
  return `${pattern} ← ${replacement || '(השמטה)'}`
}

const EMPTY_REPLACEMENT_KINDS = new Set(['novellae_prefix', 'after_al'])
// אותיות, ספרות ורווח בודד בין מילים (validate-db.sh), בלי ביטוי מקונן
const isNormalized = (s) => /^[א-תa-z0-9 ]+$/.test(s) && s === s.trim() && !s.includes('  ')

/**
 * @param {Array<{id:number, kind:string, pattern:string, replacement:string}>} rows
 */
export function compileRules(rows) {
  const rules = { collective: [], section: [], novellae: [], phrases: new Map(), size: 0 }
  for (const r of [...rows].sort((a, b) => a.id - b.id)) {
    // שורה פסולה נשמטת כמו באפליקציה, גם אם עקפה את validate-db.sh
    if (!r.pattern || (!r.replacement && !EMPTY_REPLACEMENT_KINDS.has(r.kind))) continue
    if (r.kind === 'collective') rules.collective.push(r)
    else if (r.kind === 'section') rules.section.push(r)
    else if (r.kind === 'novellae_prefix') rules.novellae.push(r)
    else if (r.kind === 'phrase' || r.kind === 'after_al') {
      const words = r.pattern.split(' ')
      if (!rules.phrases.has(words[0])) rules.phrases.set(words[0], [])
      rules.phrases.get(words[0]).push({ words, replacement: r.replacement, afterAl: r.kind === 'after_al', id: r.id })
    } else continue
    rules.size++
  }
  return rules
}

/** כינויי המבנה: אוסף ספרים, ר"ת של מסכת ותחיליות חידושים. */
function structural(title, rules) {
  const out = []
  for (const r of rules.collective) {
    if (title.startsWith(r.pattern + ' ')) out.push({ alias: r.replacement + ' ' + title.slice(r.pattern.length + 1), ids: [r.id] })
  }
  for (const r of rules.section) {
    if (!title.endsWith(' ' + r.pattern)) continue
    let owner = title.slice(0, title.length - r.pattern.length - 1)
    if (owner.endsWith(' מסכת')) owner = owner.slice(0, -' מסכת'.length)
    if (!owner.endsWith(' על') || owner.length <= ' על'.length) continue
    owner = owner.slice(0, -' על'.length)
    out.push({ alias: owner + ' ' + r.replacement, ids: [r.id] })
    for (const p of rules.novellae) {
      if (owner.startsWith(p.pattern + ' ') && owner.length > p.pattern.length + 1) {
        out.push({ alias: owner.slice(p.pattern.length + 1) + ' ' + r.replacement, ids: [r.id, p.id] })
      }
    }
  }
  return out
}

/** צירופים שאפשר לכתוב אחרת, לכל אורך הטקסט: מכפלת החלופות, עד MAX_VARIANTS. */
function phraseVariants(text, rules) {
  if (rules.phrases.size === 0) return []
  const words = text.split(' ')
  const slots = []
  let changed = false
  for (let i = 0; i < words.length; ) {
    let best = 0
    let alternatives = []
    for (const p of rules.phrases.get(words[i]) || []) {
      const n = p.words.length
      if (i + n > words.length || p.words.some((w, k) => words[i + k] !== w)) continue
      if (p.afterAl && (i === 0 || words[i - 1] !== 'על' || (p.replacement === '' && i + n === words.length))) continue
      if (n > best) {
        best = n
        alternatives = [p]
      } else if (n === best) alternatives.push(p)
    }
    if (best) {
      changed = true
      const slot = [{ text: words.slice(i, i + best).join(' '), id: null }]
      for (const p of alternatives) if (!slot.some((s) => s.text === p.replacement)) slot.push({ text: p.replacement, id: p.id })
      slots.push(slot)
      i += best
    } else {
      slots.push([{ text: words[i], id: null }])
      i++
    }
  }
  if (!changed) return []

  // מונה מרובה-בסיסים: המשבצת השמאלית מתחלפת לאט ביותר, כמו itertools.product
  const out = []
  const pos = new Array(slots.length).fill(0)
  for (;;) {
    let k = slots.length - 1
    while (k >= 0 && pos[k] === slots[k].length - 1) pos[k--] = 0
    if (k < 0) break
    pos[k]++
    const parts = []
    const ids = []
    slots.forEach((slot, s) => {
      const choice = slot[pos[s]]
      if (choice.text) parts.push(choice.text)
      if (choice.id !== null) ids.push(choice.id)
    })
    out.push({ alias: parts.join(' '), ids })
    if (out.length === MAX_VARIANTS) break
  }
  return out
}

/**
 * הכינויים שהכללים גוזרים מכותרת מנורמלת, כל אחד עם ה-id של הכללים שיצרו אותו.
 * @returns {Array<{alias:string, ids:number[]}>}
 */
export function deriveWithSources(title, rules) {
  const result = []
  const seen = new Set([title])
  const sources = [{ alias: title, ids: [] }]
  for (const s of structural(title, rules)) {
    sources.push(s)
    if (!seen.has(s.alias)) {
      seen.add(s.alias)
      result.push(s)
    }
  }
  for (const source of sources) {
    for (const v of phraseVariants(source.alias, rules)) {
      if (seen.has(v.alias)) continue
      seen.add(v.alias)
      result.push({ alias: v.alias, ids: [...new Set([...source.ids, ...v.ids])] })
    }
  }
  return result
}

/** הכינויים הנגזרים כמחרוזות, כמו derived_aliases ב-alias_rules.py. */
export const derivedAliases = (normalizedTitle, rules) => deriveWithSources(normalizedTitle, rules).map((d) => d.alias)

/** הצורה שבה הכללים רואים כותרת או כינוי. טקסט של אותיות עבריות ורווחים בלבד כבר מנורמל. */
export const ruleForm = (text) => (/^[א-ת ]*$/.test(text) ? text.replace(/ {2,}/g, ' ').trim() : aliasKey(text))

/**
 * צורת ההשוואה של התוכנה (bookNameAcronymForm + bookNameTractateAcronymForm): כתיב חסר,
 * בלי "על" ובלי "מסכת" שבין מילים.
 */
export function comparisonForm(normalized) {
  let t = normalized.includes('וו') || normalized.includes('יי') ? normalized.replaceAll('וו', 'ו').replaceAll('יי', 'י') : normalized
  if (t.includes(' על ')) t = t.split(' על ').join(' ')
  if (!t.includes(' מסכת ')) return t
  const words = t.split(' ')
  return words.filter((w, i) => i === 0 || i === words.length - 1 || w !== 'מסכת').join(' ')
}

/**
 * הצורות של כל ספר שאינן תלויות בכללים. הנרמול של כ-40 אלף כינויים הוא רוב העלות של הקטלוג,
 * ולכן מחושב פעם אחת לכל רשימת ספרים.
 * @param {Array<{title:string, aliases:string[]}>} books
 */
export function prepareBooks(books) {
  return books.map((b) => ({
    title: b.title,
    titleForm: ruleForm(b.title),
    claims: [...new Set([b.title, ...b.aliases].map((t) => comparisonForm(ruleForm(t))))],
  }))
}

/**
 * שלב הקטלוג: כינוי נגזר נשמט כשבצורת ההשוואה הוא שם או כינוי מפורש של ספר אחר, או נגזר גם לספר
 * אחר (דו-משמעי). לכל ספר נשאר כינוי אחד לכל צורת השוואה.
 * @param {ReturnType<typeof prepareBooks>} prepared
 * @returns {Map<string, Array<{alias:string, form:string, ids:number[]}>>} לפי שם הספר בפורק
 */
export function deriveCatalog(prepared, rules) {
  const derived = new Map()
  if (!rules.size) return derived
  const claimedBy = new Map()
  for (const book of prepared) {
    const forms = new Map()
    for (const d of deriveWithSources(book.titleForm, rules)) {
      const form = comparisonForm(d.alias)
      if (!forms.has(form)) forms.set(form, { alias: d.alias, form, ids: d.ids })
    }
    if (forms.size === 0) continue
    derived.set(book.title, [...forms.values()])
    for (const form of forms.keys()) {
      if (!claimedBy.has(form)) claimedBy.set(form, new Set())
      claimedBy.get(form).add(book.title)
    }
  }
  for (const book of prepared) {
    for (const form of book.claims) claimedBy.get(form)?.add(book.title)
  }
  const kept = new Map()
  for (const [title, list] of derived) {
    const mine = list.filter((d) => claimedBy.get(d.form).size === 1)
    if (mine.length) kept.set(title, mine)
  }
  return kept
}

/** מספר הספרים שכל כלל תורם להם כינוי, לפי id. */
export function booksPerRule(catalog) {
  const sets = new Map()
  for (const [title, list] of catalog) {
    for (const d of list) {
      for (const id of d.ids) {
        if (!sets.has(id)) sets.set(id, new Set())
        sets.get(id).add(title)
      }
    }
  }
  return new Map([...sets].map(([id, s]) => [id, s.size]))
}

/** צורת ההשוואה של כינוי ← שמות הספרים שהוא נגזר להם, לאזהרה על כינוי מפורש חדש. */
export function derivedOwners(catalog) {
  const map = new Map()
  for (const [title, list] of catalog) {
    for (const d of list) {
      if (!map.has(d.form)) map.set(d.form, [])
      map.get(d.form).push(title)
    }
  }
  return map
}

/** כינוי נגזר של הספר שזהה ל-[alias] בצורת ההשוואה, או null. */
export function coveredByRule(alias, derivedOfBook = []) {
  const form = comparisonForm(ruleForm(alias))
  return derivedOfBook.find((d) => d.form === form) ?? null
}

/**
 * ההבדל בין שני קטלוגים: הספרים שמקבלים ומאבדים כינויים נגזרים.
 * @returns {Array<{book:string, gained:string[], lost:string[]}>}
 */
export function diffCatalogs(before, after) {
  const out = []
  for (const title of new Set([...before.keys(), ...after.keys()])) {
    const a = new Map((before.get(title) || []).map((d) => [d.form, d.alias]))
    const b = new Map((after.get(title) || []).map((d) => [d.form, d.alias]))
    const gained = [...b].filter(([f]) => !a.has(f)).map(([, alias]) => alias)
    const lost = [...a].filter(([f]) => !b.has(f)).map(([, alias]) => alias)
    if (gained.length || lost.length) out.push({ book: title, gained, lost })
  }
  return out.sort((x, y) => x.book.localeCompare(y.book, 'he'))
}

/** הכללים אחרי שינויי הכללים שבסל: הסרות לפי מפתח טבעי, והוספות עם id זמני אחרי האחרון. */
export function applyRuleOps(rows, ops) {
  let next = rows.reduce((m, r) => Math.max(m, r.id), 0) + 1
  let out = rows
  for (const op of ops) {
    if (op.type === 'rule-remove') out = out.filter((r) => !sameRule(r, op))
    else if (op.type === 'rule-add' && !out.some((r) => sameRule(r, op))) {
      out = [...out, { id: next++, kind: op.kind, pattern: op.pattern, replacement: op.replacement }]
    }
  }
  return out
}

export const sameRule = (a, b) => a.kind === b.kind && a.pattern === b.pattern && a.replacement === b.replacement

/** הצורה שבה כלל נשמר: כמו כותרת אחרי normalizeForFindRefMatch. */
export const normalizeRuleText = (value) => aliasKey(value)

/**
 * בדיקות validate-db.sh בפורק על כלל חדש.
 * @returns {string|null} הודעה בעברית, או null כשהכלל תקין
 */
export function ruleProblem({ kind, pattern, replacement }) {
  if (!RULE_KINDS.includes(kind)) return 'סוג כלל לא מוכר'
  if (!pattern) return 'יש להזין את המילים שבכותרת'
  if (!isNormalized(pattern)) return 'המילים שבכותרת צריכות להיות אותיות, ספרות ורווחים בלבד'
  if (replacement && !isNormalized(replacement)) return 'החלופה צריכה להיות אותיות, ספרות ורווחים בלבד'
  // ב-category הכותרת לא תמיד פותחת בשם הקטגוריה ("ברכות" בתלמוד בבלי)
  if (replacement === pattern && kind !== 'category') return 'החלופה זהה למילים שבכותרת'
  if (!replacement && !EMPTY_REPLACEMENT_KINDS.has(kind)) return 'בסוג הזה חובה להזין חלופה'
  if (kind === 'novellae_prefix' && (replacement || pattern.includes(' '))) return 'תחילית חידושים היא מילה אחת, בלי חלופה'
  if (pattern.length > 120 || replacement.length > 120) return 'כלל ארוך מ-120 תווים'
  return null
}

/**
 * אזהרות (לא חסימה) לפני כינוי מפורש חדש: שם של ספר אחר, כינוי שכלל גוזר לספר אחר, וכינוי שכלל
 * כבר גוזר לספר הזה (רק בהוספה).
 * @param {{titlesByKey:Map<string,string>, owners:Map<string,string[]>, derived:Array<{alias:string, form:string, ids:number[]}>, rulesById:Map<number,object>, adding?:boolean}} ctx
 * @returns {Array<{title:string, message:string}>}
 */
export function literalAliasWarnings(alias, ownTitle, { titlesByKey, owners, derived = [], rulesById = new Map(), adding = false }) {
  const out = []
  const other = conflictingTitle(alias, ownTitle, titlesByKey)
  if (other) {
    out.push({ title: 'הכינוי הוא שם של ספר אחר', message: `"${alias}" הוא גם שם הספר "${other}". מי שיחפש את הספר ההוא בתוכנה עלול להגיע לספר הזה במקומו.` })
  }
  const form = comparisonForm(ruleForm(alias))
  const derivedFor = (owners.get(form) || []).filter((t) => t !== ownTitle && t !== other)
  if (derivedFor.length) {
    const more = derivedFor.length > 1 ? ` (ועוד ${derivedFor.length - 1} ספרים)` : ''
    out.push({
      title: 'הכינוי הוא שם של ספר אחר',
      message: `"${alias}" הוא כינוי שכלל כללי גוזר לספר "${derivedFor[0]}"${more}. כינוי מפורש כאן יבטל שם את הכינוי הנגזר, ומי שיחפש אותו בתוכנה עלול להגיע לספר הזה.`,
    })
  }
  const covered = adding ? coveredByRule(alias, derived) : null
  if (covered) {
    const rules = covered.ids.map((id) => rulesById.get(id)).filter(Boolean).map((r) => `"${describeRule(r)}"`).join(', ')
    out.push({
      title: 'הכינוי כבר נגזר מכלל כללי',
      message: `הכינוי "${covered.alias}" כבר נגזר לספר הזה מכלל כללי${rules ? ` (${rules})` : ''}, והתוכנה מוצאת אותו גם בלי כינוי מפורש.`,
    })
  }
  return out
}

/**
 * מה ישתנה אם יתווסף לסל שינוי כלל: הספרים שמקבלים או מאבדים כינויים נגזרים, מול הכללים שכבר
 * אחרי הסל.
 * @param {ReturnType<typeof prepareBooks>} prepared
 * @param {Array<{id:number, kind:string, pattern:string, replacement:string}>} currentRules
 * @param {Map} currentCatalog deriveCatalog של currentRules
 * @param {{type:'rule-add'|'rule-remove', kind:string, pattern:string, replacement:string}} op
 */
export function previewRuleOp(prepared, currentRules, currentCatalog, op) {
  // App-only rules cannot change this catalog; avoid deriving every book again.
  if (APP_ONLY_KINDS.has(op.kind)) return []
  return diffCatalogs(currentCatalog, deriveCatalog(prepared, compileRules(applyRuleOps(currentRules, [op]))))
}
