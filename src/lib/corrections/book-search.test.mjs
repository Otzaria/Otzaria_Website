import { test } from 'node:test';
import assert from 'node:assert/strict';
import ErrorReport from '../../models/ErrorReport.js';
import { createRepoClient } from '../dicta/github-api.js';
import { runReportAction } from './actions.js';
import { bookSearchKey, listBookPaths, searchBooks } from './book-search.js';
import { getCorrectionsConfig } from './config.js';
import { createGitSource } from './git-source.js';
import { ByteLru } from './lru.js';
import { FakeGitHub } from './testing/fake-github.js';

const REPO = 'Otzaria/otzaria-library';
const TE = 'ToratEmetToOtzaria/ספרים/אוצריא';
const DICTA = 'DictaToOtzaria/ערוך/ספרים/אוצריא';
const FILES = {
  [`${TE}/שות/אחרונים/שות חתם סופר.txt`]: 'א',
  [`${TE}/תלמוד בבלי/ראשונים/רש"י על ברכות.txt`]: 'א',
  [`${TE}/מוסר/מסילת ישרים.txt`]: 'א',
  [`${DICTA}/מוסר/מסילת ישרים.txt`]: 'א',
  [`${DICTA}/מוסר/ביאור למסילת ישרים השלם.txt`]: 'א',
  'DictaToOtzaria/לא ערוך/ספרים/אוצריא/מוסר/מסילת ישרים גולמי.txt': 'א',
  'sefariaToOtzaria/ספרים/אוצריא/מוסר/מסילת ישרים.txt': 'א',
  'scripts/מסילת ישרים.txt': 'א',
  'README.md': 'א',
};
const listing = async (gh) => {
  const client = createRepoClient({ repo: REPO, token: null, fetchImpl: gh.fetch });
  const git = createGitSource({ client, ref: 'main', cache: new ByteLru(1 << 20) });
  return listBookPaths(git, (await git.getHead()).commitSha);
};
const names = (paths, q) => searchBooks(paths, q).books.map((b) => b.name);

test('רשימת הספרים: כל תיקיות המקור שמותר לבחור מהן, בלי ספריא, בלי גולמי ובלי קבצים שאינם ספרים', async () => {
  const { paths, incomplete } = await listing(new FakeGitHub({ repo: REPO, files: FILES }));
  assert.equal(incomplete, false);
  assert.deepEqual([...paths].sort(), Object.keys(FILES).filter((p) => p.startsWith(TE) || p.startsWith(DICTA)).sort());
});

test('עץ שגיטהאב חתך מדווח כחיפוש חלקי, ולא כ"לא נמצא"', async () => {
  const gh = new FakeGitHub({ repo: REPO, files: FILES });
  gh.truncateTrees = true;
  assert.deepEqual(await listing(gh), { paths: [], incomplete: true });
});

test('חיפוש: מירכאות וגרשיים, שם חלקי, סדר מילים, ניקוד ושם התיקייה', () => {
  const paths = Object.keys(FILES).filter((p) => p.startsWith(TE));
  for (const q of ['שו"ת חתם סופר', 'שו״ת חתם סופר', 'סופר חתם', 'חתם']) assert.deepEqual(names(paths, q), ['שות חתם סופר'], q);
  for (const q of ['רש״י ברכות', 'רשי ברכות', 'ברכות, רש"י', 'רש"י בבלי']) assert.deepEqual(names(paths, q), ['רש"י על ברכות'], q);
  assert.deepEqual(names(paths, 'מְסִלַּת'), []); // כתיב חסר אינו מושלם אוטומטית
  assert.deepEqual(names(paths, 'מְסִילַּת יְשָׁרִים'), ['מסילת ישרים']);
  for (const q of ['', ' ', 'מ', '"', '..']) assert.deepEqual(searchBooks(paths, q), { books: [], total: 0 }, q);
});

test('שמות זהים: שניהם מוחזרים, ראשונים, עם התיקייה שמבחינה ביניהם; מעבר לתקרה — הסכום המלא', () => {
  const paths = Object.keys(FILES).filter((p) => p.startsWith(TE) || p.startsWith(DICTA));
  const r = searchBooks(paths, 'מסילת ישרים');
  assert.deepEqual(r.books.map((b) => [b.name, b.folder]), [
    ['מסילת ישרים', `${DICTA}/מוסר`], ['מסילת ישרים', `${TE}/מוסר`], ['ביאור למסילת ישרים השלם', `${DICTA}/מוסר`],
  ]);
  const limited = searchBooks(paths, 'מסילת ישרים', 1);
  assert.deepEqual([limited.books.length, limited.total], [1, 3]);
});

test('bookSearchKey: פיסוק הוא רווח', () => {
  assert.equal(bookSearchKey('  תורה־תמימה (בראשית), חלק א׳ '), 'תורה תמימה בראשית חלק א');
});

test('הפעולה search_source_books: מתנדב ומנהל ספרים מקבלים נתיב, משתמש רגיל לא', async (t) => {
  t.mock.method(ErrorReport, 'findById', () => ({ select: () => ({ lean: async () => ({ reportKind: 'text_correction' }) }) }));
  const gh = new FakeGitHub({ repo: REPO, files: FILES });
  const run = (user, body) => runReportAction({
    user, id: 'a'.repeat(24), body: { action: 'search_source_books', ...body }, config: getCorrectionsConfig({}, {}), deps: { githubFetch: gh.fetch },
  });
  for (const user of [{ role: 'user', isCorrectionsVolunteer: true }, { role: 'admin' }, { role: 'admin_books' }]) {
    const res = await run(user, { query: 'שו"ת חתם סופר' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.books.map((b) => b.path), [`${TE}/שות/אחרונים/שות חתם סופר.txt`]);
  }
  assert.equal((await run({ role: 'user' }, { query: 'חתם' })).status, 403);
  assert.equal((await run({ role: 'admin' }, {})).status, 400);
  gh.hooks.beforeRequest = async () => new Response('{}', { status: 500 });
  const down = await runReportAction({
    user: { role: 'admin' }, id: 'a'.repeat(24), body: { action: 'search_source_books', query: 'חתם' },
    config: { ...getCorrectionsConfig({}, {}), sourceHeadTtlMs: 0 }, deps: { githubFetch: gh.fetch },
  });
  assert.equal(down.body.error, 'source_unavailable');
});
