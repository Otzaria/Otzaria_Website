/**
 * מנוע כללי הכינויים מול קובץ הבדיקה המשותף של הפורק (fixtures/alias_rules_cases.tsv, עם שורות
 * AliasRules מאותו commit ב-fixtures/alias_rules.sql). הרצה: npm test
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseDump, listRules } from './dump.js'
import {
  APP_ONLY_KINDS, MAX_VARIANTS, RULE_KINDS, RULE_KIND_INFO, applyRuleOps, booksPerRule, comparisonForm, compileRules, deriveCatalog, deriveWithSources, derivedAliases,
  derivedOwners, literalAliasWarnings, prepareBooks, previewRuleOp, ruleForm, ruleProblem,
} from './aliasRules.js'

const read = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8').replace(/\r/g, '')
const FORK_ROWS = listRules(parseDump(`PRAGMA foreign_keys=OFF;\n${read('alias_rules.sql')}COMMIT;\n`))
const FORK_RULES = compileRules(FORK_ROWS)

const rows = (...list) => list.map(([kind, pattern, replacement = ''], i) => ({ id: i + 1, kind, pattern, replacement }))

test('the shared vectors of the fork match the reference engine', () => {
  assert.ok(FORK_ROWS.length > 50)
  let cases = 0
  for (const line of read('alias_rules_cases.tsv').split('\n')) {
    if (!line || line.startsWith('#')) continue
    const [title, expected = ''] = line.split('\t')
    assert.deepEqual(derivedAliases(title, FORK_RULES), expected ? expected.split('|') : [], title)
    cases++
  }
  assert.ok(cases >= 50, `only ${cases} vectors`)
})

test('collective, section and novellae prefix, with the rules that produced each alias', () => {
  const rules = compileRules(rows(['collective', 'רמבם על משנה', 'פירוש המשניות'], ['section', 'בבא מציעא', 'במ'], ['novellae_prefix', 'חידושי']))
  assert.deepEqual(deriveWithSources('רמבם על משנה ברכות', rules), [{ alias: 'פירוש המשניות ברכות', ids: [1] }])
  assert.deepEqual(derivedAliases('חידושי רמבן על מסכת בבא מציעא', rules), ['חידושי רמבן במ', 'רמבן במ'])
  assert.deepEqual(derivedAliases('על בבא מציעא', rules), [])
  assert.deepEqual(derivedAliases('רמבם על משנה', rules), [], 'a collective name needs more words after it')
})

test('phrase variants take the longest match, keep id order and stop at the cap', () => {
  const rules = compileRules(rows(['phrase', 'תוספות', 'תוס'], ['phrase', 'תוספות יום טוב', 'תויט'], ['phrase', 'יום טוב', 'יוט']))
  assert.deepEqual(derivedAliases('תוספות יום טוב על משנה', rules), ['תויט על משנה'])
  assert.deepEqual(derivedAliases('תוספות על יום טוב', rules), ['תוספות על יוט', 'תוס על יום טוב', 'תוס על יוט'])
  const many = compileRules(rows(['phrase', 'א', 'ב']))
  assert.equal(derivedAliases('א א א א א א א', many).length, MAX_VARIANTS)
})

test('after_al applies only right after "על", and an empty replacement only when words follow', () => {
  const rules = compileRules(rows(['after_al', 'משנה תורה הלכות'], ['after_al', 'משנה תורה הלכות', 'רמבם']))
  assert.deepEqual(derivedAliases('כסף משנה על משנה תורה הלכות שבת', rules), ['כסף משנה על שבת', 'כסף משנה על רמבם שבת'])
  assert.deepEqual(derivedAliases('משנה תורה הלכות שבת', rules), [])
  assert.deepEqual(derivedAliases('פירוש על משנה תורה הלכות', rules), ['פירוש על רמבם'])
})

test('category rules are known but applied only in the app', () => {
  assert.ok(RULE_KINDS.includes('category') && APP_ONLY_KINDS.has('category'))
  assert.ok(RULE_KIND_INFO.category.label)
  const rules = compileRules(rows(['category', 'משנה', 'משניות']))
  assert.equal(rules.size, 0)
  assert.deepEqual(deriveWithSources('משנה ברכות', rules), [])
})

test('unknown kinds are ignored', () => {
  const rules = compileRules(rows(['future_kind', 'תוספות', 'תוס']))
  assert.equal(rules.size, 0)
  assert.deepEqual(derivedAliases('תוספות על ברכות', rules), [])
})

test('category previews do not traverse the book catalog', () => {
  const prepared = { [Symbol.iterator]() { throw new Error('catalog must not be traversed') } }
  for (const type of ['rule-add', 'rule-remove']) {
    assert.deepEqual(previewRuleOp(prepared, [], new Map(), {
      type, kind: 'category', pattern: 'תלמוד בבלי', replacement: 'תלמוד בבלי',
    }), [])
  }
})

test('invalid rows are skipped like the app does: empty pattern, empty required replacement', () => {
  const rules = compileRules(rows(['phrase', 'תוספות'], ['collective', 'רמבם על משנה'], ['section', 'ברכות'], ['phrase', '', 'תוס'], ['after_al', '']))
  assert.equal(rules.size, 0)
  assert.deepEqual(derivedAliases('רמבם על משנה ברכות', rules), [])
  assert.deepEqual(derivedAliases('תוספות על ברכות', rules), [])
})

test('the comparison form drops inner "על"/"מסכת" and double vav/yod, like the app', () => {
  assert.equal(comparisonForm('ריטבא על מסכת ראש השנה'), 'ריטבא ראש השנה')
  assert.equal(comparisonForm('על התורה'), 'על התורה')
  assert.equal(comparisonForm('מסכת ברכות'), 'מסכת ברכות')
  assert.equal(comparisonForm('שוויון'), 'שויון')
  assert.equal(ruleForm('רמב"ם, הל\' שבת'), 'רמבם הל שבת')
})

test('the catalog step drops derived aliases that name another book or are ambiguous', () => {
  const rules = compileRules(rows(['phrase', 'תוספות', 'תוס']))
  const books = [
    { title: 'תוספות על ברכות', aliases: [] },
    { title: 'תוספות על שבת', aliases: [] },
    { title: 'תוס שבת', aliases: [] }, // השם של ספר אחר
    { title: 'תוספות ישנים על יומא', aliases: [] },
    { title: 'אחר', aliases: ['תוס ישנים יומא'] }, // כינוי מפורש של ספר אחר
    { title: 'תוספות הרא"ש על ברכות', aliases: [] },
  ]
  const catalog = deriveCatalog(prepareBooks(books), rules)
  assert.deepEqual(catalog.get('תוספות על ברכות').map((d) => d.alias), ['תוס על ברכות'])
  assert.equal(catalog.has('תוספות על שבת'), false)
  assert.equal(catalog.has('תוספות ישנים על יומא'), false)
  assert.deepEqual(catalog.get('תוספות הרא"ש על ברכות').map((d) => d.alias), ['תוס הראש על ברכות'])
  assert.deepEqual(booksPerRule(catalog), new Map([[1, 2]]))
  assert.deepEqual(derivedOwners(catalog).get('תוס ברכות'), ['תוספות על ברכות'])
})

test('rule validation follows validate-db.sh', () => {
  assert.equal(ruleProblem({ kind: 'phrase', pattern: 'תוספות', replacement: 'תוס' }), null)
  assert.equal(ruleProblem({ kind: 'after_al', pattern: 'משנה תורה', replacement: '' }), null)
  assert.equal(ruleProblem({ kind: 'novellae_prefix', pattern: 'חידושי', replacement: '' }), null)
  assert.match(ruleProblem({ kind: 'other', pattern: 'א', replacement: 'ב' }), /לא מוכר/)
  assert.match(ruleProblem({ kind: 'phrase', pattern: 'תוס\'', replacement: 'ת' }), /אותיות/)
  assert.match(ruleProblem({ kind: 'phrase', pattern: 'תוספות', replacement: '' }), /חובה/)
  assert.match(ruleProblem({ kind: 'section', pattern: 'ברכות', replacement: 'ברכות' }), /זהה/)
  assert.equal(ruleProblem({ kind: 'category', pattern: 'תלמוד בבלי', replacement: 'תלמוד בבלי' }), null)
  assert.match(ruleProblem({ kind: 'category', pattern: 'משנה', replacement: '' }), /חובה/)
  assert.match(ruleProblem({ kind: 'novellae_prefix', pattern: 'חידושי הר', replacement: '' }), /מילה אחת/)
  assert.match(ruleProblem({ kind: 'phrase', pattern: '', replacement: 'א' }), /יש להזין/)
})

test('rule ops: removals by natural key, additions after the highest id', () => {
  const base = rows(['phrase', 'א', 'ב'], ['phrase', 'ג', 'ד'])
  const out = applyRuleOps(base, [{ type: 'rule-remove', kind: 'phrase', pattern: 'א', replacement: 'ב' }, { type: 'rule-add', kind: 'phrase', pattern: 'ה', replacement: 'ו' }])
  assert.deepEqual(out.map((r) => [r.id, r.pattern]), [[2, 'ג'], [3, 'ה']])
})

test('preview lists the books that gain or lose derived aliases', () => {
  const books = [{ title: 'תוספות על ברכות', aliases: [] }, { title: 'רשי על ברכות', aliases: [] }]
  const prepared = prepareBooks(books)
  const current = rows(['phrase', 'תוספות', 'תוס'])
  const catalog = deriveCatalog(prepared, compileRules(current))
  assert.deepEqual(previewRuleOp(prepared, current, catalog, { type: 'rule-add', kind: 'phrase', pattern: 'רשי', replacement: 'פירוש רשי' }), [
    { book: 'רשי על ברכות', gained: ['פירוש רשי על ברכות'], lost: [] },
  ])
  assert.deepEqual(previewRuleOp(prepared, current, catalog, { type: 'rule-remove', kind: 'phrase', pattern: 'תוספות', replacement: 'תוס' }), [
    { book: 'תוספות על ברכות', gained: [], lost: ['תוס על ברכות'] },
  ])
})

test('literal alias warnings: another title, another book\'s derived alias, already derived here', () => {
  const books = [{ title: 'תוספות על ברכות', aliases: [] }, { title: 'תוספות על שבת', aliases: [] }, { title: 'ברכות', aliases: [] }]
  const current = rows(['phrase', 'תוספות', 'תוס'])
  const catalog = deriveCatalog(prepareBooks(books), compileRules(current))
  const ctx = (title) => ({
    titlesByKey: new Map(books.map((b) => [b.title, b.title])),
    owners: derivedOwners(catalog),
    derived: catalog.get(title),
    rulesById: new Map(current.map((r) => [r.id, r])),
    adding: true,
  })
  const own = literalAliasWarnings('תוס\' ברכות', 'תוספות על ברכות', ctx('תוספות על ברכות'))
  assert.equal(own.length, 1)
  assert.match(own[0].message, /כבר נגזר לספר הזה מכלל כללי \("תוספות ← תוס"\)/)
  const other = literalAliasWarnings('תוס על ברכות', 'תוספות על שבת', ctx('תוספות על שבת'))
  assert.equal(other.length, 1)
  assert.match(other[0].message, /שכלל כללי גוזר לספר "תוספות על ברכות"/)
  assert.match(literalAliasWarnings('ברכות', 'תוספות על שבת', ctx('תוספות על שבת'))[0].message, /הוא גם שם הספר "ברכות"/)
  assert.deepEqual(literalAliasWarnings('תוס ברכות', 'תוספות על ברכות', { ...ctx('תוספות על ברכות'), adding: false }), [])
})
