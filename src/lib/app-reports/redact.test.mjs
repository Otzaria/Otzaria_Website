/**
 * בדיקות השמטת מידע אישי לפני פרסום ציבורי ב-GitHub. הרצה:
 * node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/app-reports/redact.test.mjs
 * כל הערכים כאן בדויים.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { redactEmails, redactPersonalData } from './redact.js';
import { sanitizeUserText, buildIssueTitle, buildIssueBody, buildMergeComment, canAppendTriage } from './issue-text.js';
import { buildInboundComment, buildOutboundComment } from './inbound.js';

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

test('שם תיקיית הבית מושמט בשלמותו: עברית, רווחים, URI ושמות ארוכים', () => {
  for (const name of ['משה', 'משה כהן', 'Moshe Cohen', 'Moshe%20Cohen', "O'Connor", 'm'.repeat(100)]) {
    for (const root of ['/home/', '/Users/', 'file:///Users/', 'C:\\Users\\', 'd:/users/']) {
      const separator = root.startsWith('C:') ? '\\' : '/';
      assert.equal(redactPersonalData(`${root}${name}${separator}Documents${separator}x.txt`), `${root}<user>${separator}Documents${separator}x.txt`);
    }
  }
  assert.equal(redactPersonalData('נשמר ב-/Users/משה.'), 'נשמר ב-/Users/<user>');
  for (const text of ['/home/%USER%/x', '/Users/Default User/x', '/Users/$USER/x', '/Users/{USER}/x']) {
    assert.equal(redactPersonalData(text), text);
  }
});

test('גרסה מספרית בת ארבעה רכיבים נשמרת רק בשדות גרסה ידועים', () => {
  const report = {
    reportId: 'test-report', type: 'bug', trigger: 'manual', platform: 'linux',
    title: 'הקובץ ב-/home/משה/x', description: 'from 84.229.10.7',
    appVersion: '1.2.3.4', osVersion: '6.12.10.2', arch: 'arm64',
  };
  for (const body of [buildIssueBody(report), buildMergeComment(report)]) {
    assert.match(body, /\| גרסה \| 1\.2\.3\.4 \|/);
    assert.match(body, /\| מערכת הפעלה \| linux 6\.12\.10\.2 \(arm64\) \|/);
    assert.doesNotMatch(body, /84\.229\.10\.7/);
  }
  assert.equal(redactPersonalData('1.2.3.4'), '<ip>');
  assert.equal(redactPersonalData('version: 1.2.3.4'), 'version: 1.2.3.4');
  assert.equal(redactPersonalData('גרסה: 1.2.3.4'), 'גרסה: 1.2.3.4');
  const hostile = { ...report, osVersion: 'from 84.229.10.7 C:\\Users\\משה\\x|bad\nline' };
  assert.match(buildIssueBody(hostile), /from <ip> C:\\\\Users\\\\<user>\\\\x\\\|bad line/);
});

test('טוקני Bearer ושמות מחשב אינם תלויים ברישיות, ומזהי ארכיטקטורה נשמרים', () => {
  assert.equal(redactPersonalData('bearer ' + 'b'.repeat(30)), 'bearer <token>');
  assert.equal(redactPersonalData('desktop-ab12cd3 LAPTOP-aB12Cd3'), '<host> <host>');
  assert.equal(redactPersonalData('WIN-ARM64'), '<host>');
  for (const value of ['win-arm64', 'win-amd64', 'win-arm32', 'win-x64']) assert.equal(redactPersonalData(value), value);
});

test('JWT מושמט גם לצד מקטע לא תואם, בלי לפגוע בטקסט או בנקודות שאחריו', () => {
  const jwt = `eyJ${'a'.repeat(15)}.${'b'.repeat(15)}.${'c'.repeat(15)}`;
  for (const prefix of ['', 'prefix-', 'eyJbad.']) {
    assert.equal(redactPersonalData(`${prefix}${jwt}.suffix`), `${prefix}<token>.suffix`);
  }
  assert.equal(redactPersonalData('eyJ-not-a-valid.jwt.x'), 'eyJ-not-a-valid.jwt.x');
});

test('כל הערוצים הציבוריים משחירים שמות בית בלי לשנות את הדיווח הפנימי', () => {
  const sensitive = '/Users/משה כהן/Documents/x.txt';
  const report = { reportId: 'test-report', type: 'bug', trigger: 'manual', title: sensitive, description: sensitive, platform: 'linux' };
  const before = structuredClone(report);
  const outputs = [buildIssueTitle(report), buildIssueBody(report), buildMergeComment(report),
    buildInboundComment({ reportId: report.reportId, message: sensitive }),
    buildOutboundComment({ reportId: report.reportId, subject: sensitive, message: sensitive })];
  for (const output of outputs) { assert.doesNotMatch(output, /משה|כהן/); assert.match(output, /<user>/); }
  assert.deepEqual(report, before);
  const mixed = `${sensitive} 050-1234567 desktop-ab12cd3 bearer ${'b'.repeat(30)}`;
  assert.equal(redactPersonalData(redactPersonalData(mixed)), redactPersonalData(mixed));
});

test('כמעט-התאמות ארוכות ל-JWT, נתיבי בית ו-IP מסתיימות בזמן חסום', () => {
  const moduleUrl = new URL('./redact.js', import.meta.url).href;
  const child = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import {redactPersonalData} from ${JSON.stringify(moduleUrl)};
    const jwt = 'eyJaaaaaaaaaa-'.repeat(40000);
    assert.equal(redactPersonalData(jwt), jwt);
    const path = '/home/' + 'a '.repeat(100000) + '?';
    assert.ok(redactPersonalData(path).startsWith('/home/<user>'));
    const ips = '111.111.111.1111 '.repeat(20000);
    assert.equal(redactPersonalData(ips), ips);
  `], { encoding: 'utf8', timeout: 2000 });
  assert.equal(child.error, undefined, child.error?.message);
  assert.equal(child.status, 0, child.stderr);
});

test('הרחבות: טלפון בסוגריים/בלי +, MAC, AKIA/glpat, סיסמה בכתובת', () => {
  assert.equal(redactPersonalData('התקשר (050) 123-4567 עכשיו'), 'התקשר <phone> עכשיו');
  assert.equal(redactPersonalData('tel 972501234567.'), 'tel <phone>.');
  assert.equal(redactPersonalData('mac aa:bb:cc:dd:ee:ff ok'), 'mac <host> ok');
  assert.equal(redactPersonalData('key AKIAABCDEFGHIJKLMNOP x'), 'key <token> x');
  assert.equal(redactPersonalData('t glpat-abcdefghij0123456789 x'), 't <token> x');
  assert.equal(redactPersonalData('mongodb://u:p4ss@db.example.com/x'), 'mongodb://<token>@db.example.com/x');
  assert.equal(redactPersonalData('https://user:pass@x.com/a'), 'https://<token>@x.com/a');
});

test('הרחבות: טקסט לגיטימי לא נפגע ואידמפוטנטי', () => {
  for (const t of ['12:34:56 שעה', '(ראו סעיף 5) 1234567', 'id 97250123456789012', 'http://localhost:3000/a', 'a:b:c', 'ver (05) 12', 'פונקציה (0) 123']) {
    assert.equal(redactPersonalData(t), t);
  }
  const once = redactPersonalData('(050) 123-4567 aa:bb:cc:dd:ee:ff https://u:p@x.com');
  assert.equal(redactPersonalData(once), once);
  const t0 = Date.now();
  redactPersonalData('https://' + 'a'.repeat(50000) + ':' + 'b'.repeat(50000));
  redactPersonalData('aa:'.repeat(30000));
  assert.ok(Date.now() - t0 < 1500);
});
