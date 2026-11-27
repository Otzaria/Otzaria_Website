/**
 * בדיקות השמטת מידע אישי לפני פרסום ציבורי ב-GitHub. הרצה:
 * node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/app-reports/redact.test.mjs
 * כל הערכים כאן בדויים.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redactEmails, redactPersonalData } from './redact.js';
import { sanitizeUserText, buildIssueBody, canAppendTriage } from './issue-text.js';

test('מייל: נשמרת ההתנהגות הקיימת', () => {
  assert.equal(redactEmails('כתבו אל a.b+c@mail.co.il או x@y.io'), 'כתבו אל <email> או <email>');
  assert.equal(redactPersonalData('כתבו אל a.b+c@mail.co.il'), 'כתבו אל <email>');
  assert.equal(redactPersonalData(null), '');
});

test('נתיב Windows עם שם משתמש: השם מוחלף, שאר הנתיב נשאר', () => {
  assert.equal(redactPersonalData('C:\\Users\\Moshe Cohen\\AppData\\Roaming\\otzaria\\log.txt'),
    'C:\\Users\\<user>\\AppData\\Roaming\\otzaria\\log.txt');
  assert.equal(redactPersonalData('d:/users/yossi/Documents/a.pdf'), 'd:/users/<user>/Documents/a.pdf');
  assert.equal(redactPersonalData('file:///C:/Users/yossi/x'), 'file:///C:/Users/<user>/x');
  assert.equal(redactPersonalData('"C:\\\\Users\\\\yossi\\\\x"'), '"C:\\\\Users\\\\<user>\\\\x"');
  assert.equal(redactPersonalData('נשמר ב-C:\\Users\\yossi'), 'נשמר ב-C:\\Users\\<user>');
});

test('נתיב Windows של פרופיל כללי נשאר כמו שהוא', () => {
  for (const p of ['C:\\Users\\Public\\Documents', 'C:\\Users\\Default\\x', 'C:\\Users\\All Users\\x', 'C:\\Users\\%USERNAME%\\x']) {
    assert.equal(redactPersonalData(p), p);
  }
});

test('נתיבי בית ב-macOS ו-Linux', () => {
  assert.equal(redactPersonalData('/Users/yossi/Library/Logs/x'), '/Users/<user>/Library/Logs/x');
  assert.equal(redactPersonalData('at /home/yossi/.local/share/otzaria'), 'at /home/<user>/.local/share/otzaria');
  assert.equal(redactPersonalData('/Users/Shared/x'), '/Users/Shared/x');
});

test('טלפון ישראלי ובינלאומי', () => {
  assert.equal(redactPersonalData('טלפון 050-1234567 בערב'), 'טלפון <phone> בערב');
  assert.equal(redactPersonalData('בבית 02-6543210'), 'בבית <phone>');
  assert.equal(redactPersonalData('נייד 0521234567.'), 'נייד <phone>.');
  assert.equal(redactPersonalData('+972 52 123 4567'), '<phone>');
  assert.equal(redactPersonalData('+972-52-1234567'), '<phone>');
});

test('שם מחשב, כתובת IP וטוקנים', () => {
  assert.equal(redactPersonalData('host DESKTOP-AB12CD3 crashed'), 'host <host> crashed');
  assert.equal(redactPersonalData('from 84.229.10.7 port'), 'from <ip> port');
  assert.equal(redactPersonalData('token ghp_' + 'a'.repeat(36)), 'token <token>');
  assert.equal(redactPersonalData('Authorization: Bearer ' + 'b'.repeat(30)), 'Authorization: Bearer <token>');
});

test('לא פוגע בגרסאות, מספרי בנייה, מזהים ושורות stack', () => {
  const keep = [
    '0.9.98', '10.0.26200', '10.0.22631.4890', 'Windows 10.0.19045 (x64)', '#12 main (package:otzaria/main.dart:123:45)',
    'issue #4707', 'v1.2.3.4', 'version 2.0.0.1', '127.0.0.1:8080', '192.168.1.5', 'win-arm64', 'reportId 6f1c1f0e-8a43-4d1f-9b7e-1f0b7c7f0a11',
    'C:\\Program Files\\Otzaria\\otzaria.exe', '0x00007ff6a1b2c3d4',
  ];
  for (const s of keep) assert.equal(redactPersonalData(s), s, s);
});

test('הטקסט הציבורי ב-issue עובר את ההשמטה (תיאור, שלבים, חתימה)', () => {
  const report = {
    reportId: '6f1c1f0e-8a43-4d1f-9b7e-1f0b7c7f0a11', type: 'crash', trigger: 'manual', platform: 'windows',
    title: 'קריסה', appVersion: '0.9.98', osVersion: '10.0.26200', arch: 'x64',
    description: 'הקובץ ב-C:\\Users\\yossi\\Desktop, טלפון 050-1234567',
    stepsToReproduce: 'פתחתי את /home/yossi/x',
    signature: { exceptionType: 'FileSystemException', frames: ['open C:\\Users\\yossi\\AppData\\x.db'] },
  };
  const body = buildIssueBody(report);
  assert.doesNotMatch(body, /yossi/);
  assert.doesNotMatch(body, /1234567/);
  assert.match(body, /C:\\Users\\<user>\\Desktop/);
  assert.match(body, /<phone>/);
  assert.match(body, /10\.0\.26200 \(x64\)/);
  assert.equal(sanitizeUserText('DESKTOP-AB12CD3'), '<host>');
});

test('נתיב בית בתוך URI של קובץ או אחרי תחילית עברית', () => {
  assert.equal(redactPersonalData('file:///Users/yossi/Library/x.dart'), 'file:///Users/<user>/Library/x.dart');
  assert.equal(redactPersonalData('file:///home/yossi/otzaria/main.dart'), 'file:///home/<user>/otzaria/main.dart');
  assert.equal(redactPersonalData('נשמר ב-/home/yossi/x'), 'נשמר ב-/home/<user>/x');
  assert.equal(redactPersonalData('נשמר ב/Users/yossi/x'), 'נשמר ב/Users/<user>/x');
  // נתיב בתוך כתובת אתר אינו תיקיית בית
  for (const keep of ['https://example.com/Users/yossi', 'https://github.com/o/r/blob/dev/home/x']) {
    assert.equal(redactPersonalData(keep), keep);
  }
});

test('נתיב Windows: מפריד מסוג אחר בהמשך המשפט לא בולע את הטקסט', () => {
  assert.equal(redactPersonalData('C:\\Users\\yossi is missing / here'), 'C:\\Users\\<user> is missing / here');
  assert.equal(redactPersonalData('d:/users/yossi cohen/x and \\ more'), 'd:/users/<user>/x and \\ more');
});

test('טלפון עם קידומת 00972', () => {
  assert.equal(redactPersonalData('חייגו 00972-50-1234567'), 'חייגו <phone>');
  assert.equal(redactPersonalData('00972501234567'), '<phone>');
});

test('השמטה בתיאור אינה מונעת צירוף הפענוח לגוף ה-issue', () => {
  const report = { description: 'נפל ב-C:\\Users\\yossi\\x, טלפון 050-1234567, a@b.io', appVersion: '1.0', osVersion: '10', arch: 'x64', stepsToReproduce: '' };
  assert.equal(canAppendTriage(report), true);
  assert.equal(canAppendTriage({ ...report, description: 'יש כאן <details> פתוח' }), false);
  assert.equal(canAppendTriage({ ...report, description: 'נפל ב-C:\\Users\\yossi\\x <details>' }), false);
});
