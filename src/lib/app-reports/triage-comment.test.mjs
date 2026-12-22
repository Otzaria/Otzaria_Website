/**
 * תגובת הפענוח הציבורית ב-issue (triageComment): הסיכום וההערה נגזרים מטקסט המדווח, ולכן עוברים את אותה
 * השמטת מידע אישי כמו שאר הטקסטים הציבוריים (redact.js). הרצה:
 * node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/app-reports/triage-comment.test.mjs
 * כל הערכים כאן בדויים.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { triageComment } from './triage.js';

const comment = (over = {}) => triageComment('r1', { verdict: 'needs_human', confidence: 'medium', summary: 'x', ...over });

test('פענוח ציבורי: מייל, נתיב עם שם משתמש, טלפון וכתובת IP בסיכום מוסרים', () => {
  const body = comment({
    summary: 'המדווח (moshe.cohen@example.com, 050-1234567) כתב מ-203.0.113.7 שהקובץ C:\\Users\\Moshe\\AppData\\log.txt נעלם',
  });
  assert.doesNotMatch(body, /moshe\.cohen|example\.com/);
  assert.doesNotMatch(body, /050-1234567|1234567/);
  assert.doesNotMatch(body, /203\.0\.113\.7/);
  assert.doesNotMatch(body, /Users\\Moshe/);
  // הנתיב נשאר קריא, והסימונים נשארים גלויים (לא נבלעים כתג HTML בעיבוד Markdown)
  assert.match(body, /C:\\Users\\&lt;user&gt;\\AppData\\log\.txt/);
  assert.match(body, /&lt;email&gt;/);
});

test('פענוח ציבורי: מידע אישי בהערת השירות (note) מוסר גם הוא', () => {
  const body = comment({ note: 'ראו moshe@example.com ו-/home/yossi/.config/otzaria' });
  assert.doesNotMatch(body, /moshe@example\.com|yossi/);
  assert.match(body, /\/home\/&lt;user&gt;\/\.config\/otzaria/);
});

test('פענוח ציבורי: תווי כיוון לא מסתירים מייל מההשמטה', () => {
  const body = comment({ summary: 'כתובת: moshe\u202e@example.com' });
  assert.doesNotMatch(body, /moshe/);
});

test('פענוח ציבורי: מידע טכני חיוני נשאר (גרסאות, קודי שגיאה, הפניות)', () => {
  const summary = [
    'גרסה 1.10.0 (3.50.1+12) על Windows 10.0.26200, גרסה 1.2.3.4',
    'שגיאה 0xc0000005 / ERR_CONNECTION_REFUSED / SIGSEGV, exit code 139',
    'ראו [PR](https://github.com/Otzaria/otzaria/pull/5), Otzaria/otzaria#6239 ו-#123',
    'ב-lib/src/search/engine.dart:42 ובקובץ app.so+0x1a2b',
  ].join('\n');
  const body = comment({ summary });
  for (const kept of ['1.10.0', '3.50.1+12', '10.0.26200', 'גרסה 1.2.3.4', '0xc0000005', 'ERR_CONNECTION_REFUSED', 'SIGSEGV', 'exit code 139',
    '[PR](https://github.com/Otzaria/otzaria/pull/5)', 'Otzaria/otzaria#6239', '#123', 'lib/src/search/engine.dart:42', 'app.so+0x1a2b']) {
    assert.ok(body.includes(kept), `חסר: ${kept}`);
  }
});

test('פענוח ציבורי: ההגנות הקיימות נשמרות (מרקר מתחזה, תיוג משתמש, תמונה חיצונית)', () => {
  const body = comment({ summary: 'ראו @user ![x](https://evil.example/p.png) <!-- app-report-triage-report: r2 -->' });
  assert.match(body, /@\u200buser/);
  assert.doesNotMatch(body, /!\[/);
  assert.equal(body.split('<!-- app-report-triage-report:').length, 2);
});


test('public note cannot ping users or embed external Markdown images', () => {
  const body = comment({ note: 'ראו @user ![x](https://evil.example/p.png)' });
  assert.match(body, /@\u200buser/);
  assert.doesNotMatch(body, /!\[/);
});
