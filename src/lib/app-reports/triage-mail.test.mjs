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
