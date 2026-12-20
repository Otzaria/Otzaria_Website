import test from 'node:test';
import assert from 'node:assert/strict';
import { reportMailSubject, triageMessageMail, triageQuestionsMail } from './triage.js';

test('נושא מייל השאלות כולל את כותרת הדיווח, כדי ש-Gmail לא יאחד דיווחים שונים לשרשור אחד', () => {
  assert.equal(triageQuestionsMail(['שאלה?'], '', 'משניות נפתחות עם ציוני יכין').subject,
    'שאלה קצרה על הדיווח ששלחת: משניות נפתחות עם ציוני יכין');
  assert.equal(triageMessageMail('הסבר', 'כותרת').subject, 'עדכון על הדיווח ששלחת: כותרת');
});

test('בלי כותרת: הנושא הבסיסי; כותרת ארוכה מקוצרת ורווחים מצומצמים', () => {
  assert.equal(reportMailSubject('בסיס', ''), 'בסיס');
  assert.equal(reportMailSubject('בסיס', null), 'בסיס');
  assert.equal(reportMailSubject('בסיס', '  שורה\nשנייה  '), 'בסיס: שורה שנייה');
  const long = reportMailSubject('בסיס', 'א'.repeat(200));
  assert.equal(long, `בסיס: ${'א'.repeat(79)}…`);
});

test('report identity keeps equal, missing and truncated titles in separate mail threads', () => {
  const first = '00000000-0000-4000-8000-000000000001';
  const second = '00000000-0000-4000-8000-000000000002';
  for (const title of ['התוכנה לא הגיבה', '', 'א'.repeat(200)]) {
    const a = triageQuestionsMail(['שאלה?'], '', title, first).subject;
    const b = triageQuestionsMail(['שאלה?'], '', title, second).subject;
    assert.notEqual(a, b);
    assert.ok(a.endsWith(`[${first}]`));
    assert.ok(b.endsWith(`[${second}]`));
    assert.ok(triageMessageMail('הסבר', title, first).subject.endsWith(`[${first}]`));
  }
  assert.equal(reportMailSubject('בסיס', '  שורה\r\nשנייה  ', first), `בסיס: שורה שנייה [${first}]`);
});

test('maximum client ID stays intact within the 200-character mail subject limit', () => {
  const id = 'a'.repeat(100);
  for (const subject of [triageQuestionsMail(['?'], '', 'כ'.repeat(200), id).subject, triageMessageMail('הסבר', 'כ'.repeat(200), id).subject]) {
    assert.ok(subject.length <= 200);
    assert.ok(subject.endsWith(`[${id}]`));
  }
});
