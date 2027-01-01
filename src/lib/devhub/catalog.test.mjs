/**
 * קטלוג המאגרים ומילון המונחים (catalog.js) + שלמות הנתונים ב-src/data/developers. הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { filterRepos, sortRepos, facetOptions, filterTerms, termGroups, labelSearchUrl, repoDisplayName } from './catalog.js'

const readJson = (name) => JSON.parse(readFileSync(new URL(`../../data/developers/${name}`, import.meta.url), 'utf8'))

const repo = (o) => ({ repo: 'x', heName: '', heDescription: '', technology: '', area: '', kind: 'פעיל', maintainersUnconfirmed: [], newcomerFit: false, ...o })
const REPOS = [
  repo({ repo: 'SeforimSearchEngine', heName: 'מנוע החיפוש', heDescription: 'אינדקס וחיפוש לאוצריא.', technology: 'Rust', area: 'חיפוש', newcomerFit: true }),
  repo({ repo: 'Otzaria_Website', heName: 'אתר אוצריא', technology: 'Next.js', area: 'אתר', maintainersUnconfirmed: ['dev-a'] }),
  repo({ repo: 'otzaria-library', heName: 'ספריית אוצריא', technology: 'טקסט/Python', area: 'ספרייה ונתונים', newcomerFit: true }),
  repo({ repo: 'bidi', kind: 'Fork', technology: 'Dart' }),
]

test('filterRepos: חיפוש עברי (אותיות שימוש, כתיב מלא), שם באנגלית ומתחזק', () => {
  assert.deepEqual(filterRepos(REPOS, { q: 'החיפוש' }).map((r) => r.repo), ['SeforimSearchEngine'])
  assert.deepEqual(filterRepos(REPOS, { q: 'ספריה' }).map((r) => r.repo), ['otzaria-library'])
  assert.deepEqual(filterRepos(REPOS, { q: 'website' }).map((r) => r.repo), ['Otzaria_Website'])
  assert.deepEqual(filterRepos(REPOS, { q: 'dev-a' }).map((r) => r.repo), ['Otzaria_Website'])
})

test('filterRepos: Fork מוסתרים כברירת מחדל; סינון לפי תחום, טכנולוגיה ומתאים למתחילים', () => {
  assert.ok(!filterRepos(REPOS).some((r) => r.kind === 'Fork'))
  assert.equal(filterRepos(REPOS, { includeForks: true }).length, 4)
  assert.deepEqual(filterRepos(REPOS, { area: 'אתר' }).map((r) => r.repo), ['Otzaria_Website'])
  assert.deepEqual(filterRepos(REPOS, { technology: 'Rust' }).map((r) => r.repo), ['SeforimSearchEngine'])
  assert.deepEqual(filterRepos(REPOS, { newcomer: true }).map((r) => r.repo).sort(), ['SeforimSearchEngine', 'otzaria-library'])
})

test('sortRepos: לפי שם בעברית, לפי שם המאגר, ומתאים למתחילים קודם — בלי לשנות את המקור', () => {
  const copy = [...REPOS]
  const hebrewOrder = sortRepos(REPOS, 'name').map(repoDisplayName).filter((n) => /[א-ת]/.test(n))
  assert.deepEqual(hebrewOrder, ['אתר אוצריא', 'מנוע החיפוש', 'ספריית אוצריא'])
  assert.equal(sortRepos(REPOS, 'repo')[0].repo, 'bidi')
  const nc = sortRepos(REPOS, 'newcomer')
  assert.ok(nc[0].newcomerFit && nc[1].newcomerFit && !nc[2].newcomerFit)
  assert.deepEqual(REPOS, copy)
})

test('facetOptions: ערכים עם מונה, בלי ריקים', () => {
  const opts = facetOptions(REPOS, 'area')
  assert.deepEqual(opts.map((o) => o.value).sort(), ['אתר', 'חיפוש', 'ספרייה ונתונים'].sort())
  assert.ok(opts.every((o) => o.count === 1 && o.label === o.value))
})

test('filterTerms / termGroups: חיפוש בשם האנגלי, בעברית ובהסבר; קבוצות לפי סדר הופעה', () => {
  const terms = [
    { group: 'labels', groupHe: 'תוויות', en: 'run-ci', he: 'הרץ בדיקות מלאות', explanation: 'מפעיל את שער ה-CI המלא' },
    { group: 'labels', groupHe: 'תוויות', en: 'automerge', he: 'מיזוג אוטומטי', explanation: '' },
    { group: 'pr_states', groupHe: 'מצבי PR', en: 'Draft', he: 'טיוטה', explanation: 'PR שעוד לא מוכן לסקירה.' },
  ]
  assert.deepEqual(filterTerms(terms, { q: 'run-ci' }).map((t) => t.en), ['run-ci'])
  assert.deepEqual(filterTerms(terms, { q: 'בדיקה' }).map((t) => t.en), [])
  assert.deepEqual(filterTerms(terms, { q: 'בדיקות' }).map((t) => t.en), ['run-ci'])
  assert.deepEqual(filterTerms(terms, { q: 'pull request' }).map((t) => t.en), ['Draft'], 'ראשי תיבות: PR')
  assert.deepEqual(filterTerms(terms, { group: 'pr_states' }).map((t) => t.en), ['Draft'])
  assert.deepEqual(termGroups(terms), [{ value: 'labels', label: 'תוויות', count: 2 }, { value: 'pr_states', label: 'מצבי PR', count: 1 }])
})

test('labelSearchUrl: קישור מקודד לחיפוש תווית ב-GitHub', () => {
  assert.equal(labelSearchUrl('good first issue'), 'https://github.com/Otzaria/otzaria/issues?q=is%3Aopen%20label%3A%22good%20first%20issue%22')
})

test('נתונים: הקטלוג כולל רק מאגרים ציבוריים של הארגון, בלי שדה visibility ובלי כפילויות', () => {
  const { repos, _meta } = readJson('catalog.json')
  assert.ok(_meta.status.includes('הצעה'))
  assert.ok(repos.length > 0)
  const names = new Set()
  for (const r of repos) {
    assert.equal(r.url, `https://github.com/Otzaria/${r.repo}`)
    assert.ok(!('visibility' in r), r.repo)
    assert.ok(Array.isArray(r.maintainersUnconfirmed), r.repo)
    assert.ok(!names.has(r.repo.toLowerCase()), r.repo)
    names.add(r.repo.toLowerCase())
  }
})

test('נתונים: יעדי ההעברה המוצעים הם מאגרים שבקטלוג', () => {
  const names = new Set(readJson('catalog.json').repos.map((r) => r.repo))
  for (const p of readJson('transfer-proposals.json').proposals) {
    for (const target of [p.targetRepo, ...p.alternatives]) assert.ok(names.has(target), `#${p.number} → ${target}`)
  }
})

test('נתונים: המילון ומסלול ההצטרפות שלמים; קישורים פנימיים רק לאזור המפתחים', () => {
  const { terms } = readJson('glossary.json')
  assert.ok(terms.length > 0)
  for (const t of terms) assert.ok(t.en && t.group && t.groupHe, JSON.stringify(t))
  assert.ok(terms.some((t) => t.en === 'run-ci'))
  const { steps } = readJson('onboarding.json')
  assert.ok(steps.length >= 5)
  const ids = new Set(steps.map((s) => s.id))
  assert.equal(ids.size, steps.length)
  for (const s of steps) {
    assert.ok(s.title && Array.isArray(s.body) && s.body.length, s.id)
    for (const l of s.links || []) {
      if (l.href.startsWith('/')) {
        const pathname = new URL(l.href, 'https://otzaria.org').pathname
        assert.ok(pathname.startsWith('/library/developers'), l.href)
        assert.ok(existsSync(new URL(`../../app${pathname}/page.jsx`, import.meta.url)), `Missing standalone page: ${l.href}`)
      } else {
        assert.equal(new URL(l.href).origin, 'https://github.com')
      }
    }
  }
  const text = JSON.stringify(steps)
  assert.ok(text.includes('Fixes #'), 'הסבר על קישור PR ל-issue')
  assert.ok(text.includes('run-ci'), 'הסבר על run-ci')
  assert.ok(/Fork/.test(text), 'מסלול מבוסס Fork')
})

test('repoAreas: רק מאגרים עם תחום', async () => {
  const { repoAreas } = await import('./catalog.js')
  assert.deepEqual(repoAreas([{ repo: 'a', area: 'PDF' }, { repo: 'b', area: '' }]), { a: 'PDF' })
})

test('public routing map covers the active catalog once, mapped labels exist, no preassigned owners', () => {
  const { _meta, repos: catalog } = readJson('catalog.json')
  assert.ok(catalog.every((r) => r.kind !== 'מאגר בארכיון' && !_meta.archivedExcluded.includes(r.repo)))
  const queues = readJson('routing-queues.json')
  const names = Object.values(queues).flatMap((q) => q.repos || []).map((r) => r.toLowerCase())
  assert.equal(new Set(names).size, names.length)
  assert.deepEqual(names.sort(), catalog.map((r) => r.repo.toLowerCase()).sort())
  assert.ok(catalog.every((r) => r.heName && r.area))
  const labels = new Set(readJson('glossary.json').terms.filter((t) => t.group === 'labels').map((t) => t.en.toLowerCase()))
  for (const q of Object.values(queues)) {
    assert.ok(q.description)
    assert.deepEqual(q.owners, [])
    for (const label of q.labels || []) assert.ok(labels.has(label.toLowerCase()), label)
  }
})

test('label proposal and public activity cover only active catalog repositories with no duplicate label creation', () => {
  const catalog = readJson('catalog.json').repos
  const plan = readJson('label-plan.json')
  const activity = readJson('contributor-activity.json')
  assert.deepEqual(plan.repositories.map((r) => r.repo).sort(), catalog.map((r) => r.repo).sort())
  assert.deepEqual(activity.repos.map((r) => r.repo).sort(), catalog.map((r) => r.repo).sort())
  assert.equal(new Set(plan.repositories.flatMap((r) => r.existing)).size, plan._meta.existingDistinct)
  for (const repo of plan.repositories) {
    const exists = new Set(repo.existing.map((l) => l.toLowerCase()))
    assert.equal(new Set(repo.proposed.map((l) => l.toLowerCase())).size, repo.proposed.length)
    assert.ok(repo.proposed.every((l) => !exists.has(l.toLowerCase())))
  }
})
