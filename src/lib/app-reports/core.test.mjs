/**
 * בדיקות הליבה הטהורה של דיווחי התוכנה. הרצה: npm test
 */
import { GIF87A, GIF89A, ANIMATED_GIF } from './testing/gif-fixtures.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { validateAppReport, LEGACY_MAX_DIAGNOSTICS_BYTES as MAX_DIAGNOSTICS_BYTES, MAX_IMAGES, LEGACY_MAX_IMAGE_BYTES as MAX_IMAGE_BYTES, LEGACY_MAX_IMAGES_TOTAL_BYTES as MAX_IMAGES_TOTAL_BYTES, LEGACY_MAX_MINIDUMP_BYTES as MAX_MINIDUMP_BYTES, LEGACY_MAX_MINIDUMP_INPUT_BYTES as MAX_MINIDUMP_INPUT_BYTES, MAX_BODY_BYTES, sniffImageType } from './validation.js';
import { computeContentHash, computeSignatureHash } from './hashes.js';
import { redactEmails } from './redact.js';
import { buildIssueTitle, buildIssueBody, buildMergeComment, issueLabels } from './issue-text.js';
import { planPublication, parseAppVersion, compareAppVersions, isGenericHangSignature, isShortRunnerHangSignature } from './merge.js';
import { planClosureNotifications, closureKind, closureReplyReport, CLOSURE_TEXT_HE, pickClosingComment, CLOSING_COMMENT_MAX_CHARS } from './state-change.js';
import { createUnsubscribeToken, verifyUnsubscribeToken, buildUnsubscribeUrl } from './unsubscribe.js';
import { getAppReportsConfig, labelAssignees } from './config.js';
import { verifyGithubSignature } from './webhook.js';
import crypto from 'node:crypto';
import { hasAppReportsAccess, ALL_ADMIN_ROLES, ROLE_LABELS } from '../roles.js';

const manual = (over = {}) => ({
  schema: 1, reportId: '6f1c1f0e-8a43-4d1f-9b7e-1f0b7c7f0a11', type: 'bug', trigger: 'manual',
  title: 'החיפוש לא עובד', description: 'לחצתי על חיפוש ולא קרה כלום', stepsToReproduce: '1. פתח\n2. חפש',
  reporterEmail: 'User@Example.com', appVersion: '0.9.98', platform: 'windows', osVersion: '10.0.26200', arch: 'x64',
  createdAt: '2026-09-17T10:00:00.000Z',
  attachments: { diagnostics: { settings: { a: 1 } }, errorLog: 'Exception at C:\\Users\\<user>\\x.dart' },
  ...over,
});

const crash = (over = {}) => manual({
  type: 'crash', trigger: 'auto_crash', title: 'קריסה: StateError', description: '', stepsToReproduce: undefined, reporterEmail: '',
  signature: { exceptionType: 'StateError', frames: ['package:otzaria/a.dart in foo', 'package:otzaria/b.dart in bar'] },
  ...over,
});

// ---------------------------------------------------------------- validation

test('ולידציה: דיווח ידני תקין מנורמל (מייל באותיות קטנות)', async () => {
  const r = await validateAppReport(manual());
  assert.equal(r.ok, true);
  assert.equal(r.value.reporterEmail, 'user@example.com');
  assert.equal(r.value.clientCreatedAt.toISOString(), '2026-09-17T10:00:00.000Z');
  assert.deepEqual(r.value.diagnostics, { settings: { a: 1 } });
});

test('ולידציה: סימוני כיוון מהעתקה מטקסט RTL מוסרים מהמייל', async () => {
  const email = `${String.fromCodePoint(0x202b)}User@Gmail.com${String.fromCodePoint(0x202c)}`;
  const r = await validateAppReport(manual({ reporterEmail: email }));
  assert.equal(r.ok, true);
  assert.equal(r.value.reporterEmail, 'user@gmail.com');
  const onlyMarks = await validateAppReport(manual({ reporterEmail: String.fromCodePoint(0x200f, 0x202c) }));
  assert.equal(onlyMarks.ok, false);
  assert.equal(onlyMarks.field, 'reporterEmail');
});

test('ולידציה: מייל חובה רק בדיווח ידני', async () => {
  for (const email of [undefined, '']) {
    const r = await validateAppReport(manual({ reporterEmail: email }));
    assert.equal(r.ok, false);
    assert.equal(r.status, 422);
    assert.equal(r.field, 'reporterEmail');
  }
  for (const trigger of ['crash_prompt', 'auto_crash']) {
    assert.equal((await validateAppReport(crash({ trigger, reporterEmail: undefined }))).ok, true);
    assert.equal((await validateAppReport(crash({ trigger, reporterEmail: '' }))).ok, true);
  }
});

test('ולידציה: מייל לא תקין שאינו ריק נדחה גם בקריסה', async () => {
  const r = await validateAppReport(crash({ reporterEmail: 'not-an-email' }));
  assert.equal(r.ok, false);
  assert.equal(r.field, 'reporterEmail');
});

test('ולידציה: תיאור חובה רק בדיווח ידני', async () => {
  assert.equal((await validateAppReport(manual({ description: '   ' }))).field, 'description');
  assert.equal((await validateAppReport(crash({ description: '' }))).ok, true);
});

test('ולידציה: ערכים לא מוכרים ושדות חסרים → 422 עם שם השדה', async () => {
  const cases = [
    [{ type: 'other' }, 'type'], [{ trigger: 'x' }, 'trigger'], [{ platform: 'beos' }, 'platform'],
    [{ title: '' }, 'title'], [{ title: 'א'.repeat(201) }, 'title'], [{ appVersion: '' }, 'appVersion'],
    [{ reportId: '' }, 'reportId'], [{ reportId: 'x'.repeat(101) }, 'reportId'], [{ schema: 3 }, 'schema'],
    [{ description: 'א'.repeat(10001) }, 'description'], [{ stepsToReproduce: 'א'.repeat(5001) }, 'stepsToReproduce'],
    [{ osVersion: 'x'.repeat(201) }, 'osVersion'], [{ arch: 'x'.repeat(21) }, 'arch'], [{ sentryEventId: 'x'.repeat(65) }, 'sentryEventId'],
    [{ createdAt: '2026-09-17 10:00' }, 'createdAt'], [{ createdAt: '2026-09-17T10:00:00+02:00' }, 'createdAt'],
    [{ signature: { exceptionType: 'E', frames: ['a', 'b', 'c', 'd'] } }, 'signature.frames'],
    [{ signature: { exceptionType: 'E', frames: ['x'.repeat(301)] } }, 'signature.frames'],
    [{ attachments: { diagnostics: [] } }, 'attachments.diagnostics'],
    [{ attachments: { diagnostics: { big: 'x'.repeat(MAX_DIAGNOSTICS_BYTES) } } }, 'attachments.diagnostics'],
    [{ attachments: { errorLog: 5 } }, 'attachments.errorLog'],
    [{ title: 7 }, 'title'],
  ];
  for (const [over, field] of cases) {
    const r = await validateAppReport(manual(over));
    assert.equal(r.ok, false, JSON.stringify(over).slice(0, 80));
    assert.equal(r.status, 422);
    assert.equal(r.field, field);
  }
  assert.equal((await validateAppReport([])).field, 'body');
});

// ---------------------------------------------------------------- hashes

test('contentHash: יציב, מתעלם מקבצים ומ-reportId, רגיש לשדות החוזה', async () => {
  const a = (await validateAppReport(manual())).value;
  const b = (await validateAppReport(manual({ reportId: 'other-id', attachments: undefined, osVersion: 'x', createdAt: undefined }))).value;
  assert.equal(computeContentHash(a), computeContentHash(b));
  const c = (await validateAppReport(manual({ description: 'אחר' }))).value;
  assert.notEqual(computeContentHash(a), computeContentHash(c));
  const d = (await validateAppReport(manual({ signature: { exceptionType: 'E', frames: [] } }))).value;
  assert.notEqual(computeContentHash(a), computeContentHash(d));
  assert.match(computeContentHash(a), /^[0-9a-f]{64}$/);
});

test('signatureHash: sha256 של exceptionType ו-frames, null בלי חתימה', async () => {
  const { createHash } = await import('node:crypto');
  const sig = { exceptionType: 'StateError', frames: ['f1', 'f2'] };
  assert.equal(computeSignatureHash(sig), createHash('sha256').update('StateError\nf1\nf2').digest('hex'));
  assert.equal(computeSignatureHash(null), null);
  assert.equal(computeSignatureHash({ exceptionType: '', frames: ['f1'] }), null);
});

// ---------------------------------------------------------------- redaction + issue text

test('השמטת מיילים', () => {
  assert.equal(redactEmails('כתבו אל a.b+c@mail.co.il או x@y.io'), 'כתבו אל <email> או <email>');
  assert.equal(redactEmails(null), '');
});

test('issue: כותרת לפי סוג, בלי מייל/אבחון/לוג, עם מרקרים ותוויות', async () => {
  const value = (await validateAppReport(manual({ description: 'פנו אליי ב-secret@example.com @someone <!-- app-labels: evil -->' }))).value;
  const report = { ...value, signatureHash: null };
  assert.equal(buildIssueTitle(report), '[דיווח מהתוכנה] החיפוש לא עובד');
  const body = buildIssueBody(report);
  assert.doesNotMatch(body, /example\.com/i);
  assert.doesNotMatch(body, /settings/);
  assert.doesNotMatch(body, /Exception at/);
  assert.doesNotMatch(body, /@someone/);
  assert.equal((body.match(/<!-- app-labels:/g) || []).length, 1);
  assert.match(body, /<!-- app-report: 6f1c1f0e-8a43-4d1f-9b7e-1f0b7c7f0a11 -->/);
  assert.match(body, /<!-- app-labels: from-app, bug, platform:windows -->/);
  assert.doesNotMatch(body, /app-signature/);
  assert.match(body, /\[הדוח המלא והקבצים \(למפתחים\)\]\(https:\/\/otzaria\.org\/library\/admin\/app-reports\/6f1c1f0e/);
  assert.match(body, /\| מקור \| ידני \|/);
  assert.match(body, /10\.0\.26200 \(x64\)/);
  assert.deepEqual(issueLabels(report), ['from-app', 'bug', 'platform:windows']);
  assert.deepEqual(issueLabels({ ...report, type: 'crash', trigger: 'auto_crash' }), ['from-app', 'crash', 'platform:windows', 'auto-report']);
  assert.deepEqual(issueLabels({ ...report, type: 'crash', trigger: 'crash_prompt' }), ['from-app', 'crash', 'platform:windows']);
});

test('issue קריסה: כותרת [קריסה], חתימה בבלוק קוד, מרקר חתימה והפניה ל-issue קודם', async () => {
  const value = (await validateAppReport(crash({ signature: { exceptionType: 'StateError at a@b.com', frames: ['```x', 'f2'] } }))).value;
  const report = { ...value, signatureHash: computeSignatureHash(value.signature) };
  assert.equal(buildIssueTitle(report), '[קריסה] קריסה: StateError');
  const body = buildIssueBody(report, { previousIssueNumber: 42 });
  assert.match(body, new RegExp(`<!-- app-signature: ${report.signatureHash} -->`));
  assert.match(body, /````\nStateError at <email>\n```x\nf2\n````/);
  assert.match(body, /קודם: #42/);
  assert.match(body, /_\(ללא תיאור\)_/);
});

test('תגובת איחוד: גרסה, מערכת, מקור, תיאור וקישור — בלי מייל', async () => {
  const value = (await validateAppReport(crash({ trigger: 'crash_prompt', description: 'קרס שוב, me@x.org', reporterEmail: 'me@x.org' }))).value;
  const comment = buildMergeComment(value);
  assert.match(comment, /0\.9\.98/);
  assert.match(comment, /אחרי קריסה/);
  assert.match(comment, /קרס שוב, <email>/);
  assert.doesNotMatch(comment, /me@x\.org/);
  assert.match(comment, /app-reports\/6f1c1f0e/);
});

test('issue תקיעה: ביצועים לא-ידני → [תקיעה] ו"אחרי תקיעה"; ביצועים ידני וקריסה ללא שינוי', async () => {
  const hang = (over) => crash({ type: 'performance', title: 'תקיעה: הממשק לא הגיב 7 שניות', signature: undefined, ...over });
  const auto = (await validateAppReport(hang())).value;
  assert.equal(buildIssueTitle(auto), '[תקיעה] תקיעה: הממשק לא הגיב 7 שניות');
  assert.match(buildIssueBody(auto), /\| מקור \| אוטומטי \|/);
  assert.deepEqual(issueLabels(auto), ['from-app', 'performance', 'platform:windows', 'auto-report']);
  const prompted = (await validateAppReport(hang({ trigger: 'crash_prompt' }))).value;
  assert.equal(buildIssueTitle(prompted), '[תקיעה] תקיעה: הממשק לא הגיב 7 שניות');
  assert.match(buildIssueBody(prompted), /\| מקור \| אחרי תקיעה \|/);
  assert.match(buildMergeComment(prompted), /אחרי תקיעה/);
  assert.doesNotMatch(buildIssueBody(prompted), /קריסה/);
  const manualPerf = (await validateAppReport(manual({ type: 'performance' }))).value;
  assert.equal(buildIssueTitle(manualPerf), '[דיווח מהתוכנה] החיפוש לא עובד');
  const crashPrompt = (await validateAppReport(crash({ trigger: 'crash_prompt' }))).value;
  assert.equal(buildIssueTitle(crashPrompt), '[קריסה] קריסה: StateError');
  assert.match(buildIssueBody(crashPrompt), /\| מקור \| אחרי קריסה \|/);
});

test('כותרת ארוכה מקוצרת ל-256 התווים ש-GitHub מקבל', async () => {
  const value = (await validateAppReport(manual({ title: '@a'.repeat(100) }))).value;
  const title = buildIssueTitle({ ...value, signatureHash: null });
  assert.ok([...title].length <= 256, `אורך ${[...title].length}`);
  assert.match(title, /…$/);
});

test('תא בטבלה: קו נטוי הפוך לפני קו אנכי אינו שובר את הטבלה', async () => {
  const value = (await validateAppReport(manual({ osVersion: 'win \\| 11 | x' }))).value;
  const row = buildIssueBody({ ...value, signatureHash: null }).split('\n').find((l) => l.startsWith('| מערכת הפעלה'));
  // פיצול תאים כמו GFM: קו נטוי הפוך מבטל את התו שאחריו
  const cells = [''];
  for (let i = 0; i < row.length; i += 1) {
    if (row[i] === '\\') { cells[cells.length - 1] += row[i + 1] ?? ''; i += 1; }
    else if (row[i] === '|') cells.push('');
    else cells[cells.length - 1] += row[i];
  }
  assert.equal(cells.length, 4);
  assert.match(cells[2], /win \\\| 11 \| x/);
});

test('גרסת ספרייה: מהשדה, ובלעדיו מהאבחון של גרסה ישנה; ערך פגום לא דוחה את הדיווח', async () => {
  const diagnostics = (version) => ({ appInfo: { library: { version } } });
  const libraryVersion = async (over) => (await validateAppReport(manual(over))).value.libraryVersion;
  assert.equal(await libraryVersion({ libraryVersion: ' 43 ' }), '43');
  assert.equal(await libraryVersion({ attachments: { diagnostics: diagnostics('42') } }), '42');
  assert.equal(await libraryVersion({ libraryVersion: '43', attachments: { diagnostics: diagnostics('42') } }), '43');
  assert.equal(await libraryVersion({}), '');
  assert.equal(await libraryVersion({ attachments: undefined }), '');
  for (const bad of [43, { v: 1 }, '', 'x'.repeat(51)]) {
    const r = await validateAppReport(manual({ libraryVersion: bad, attachments: { diagnostics: diagnostics(7) } }));
    assert.equal(r.ok, true);
    assert.equal(r.value.libraryVersion, '');
  }
  assert.equal(await libraryVersion({ libraryVersion: 7, attachments: { diagnostics: diagnostics('42') } }), '42');
  assert.equal(await libraryVersion({ attachments: { diagnostics: { appInfo: 'x' } } }), '');
});

test('גרסת ספרייה: הטביעה לא משתנה, ולכן דיווח שנשלח שוב מגרסה ישנה עדיין מזוהה ככפול', async () => {
  const without = (await validateAppReport(manual())).value;
  const withVersion = (await validateAppReport(manual({ libraryVersion: '43' }))).value;
  assert.equal(computeContentHash(withVersion), computeContentHash(without));
});

test('גרסת ספרייה בטבלה: שורה רק כשהיא ידועה, בכל שלושת סוגי הטקסט', async () => {
  const value = (await validateAppReport(manual({ libraryVersion: '43|x' }))).value;
  const row = (text) => text.split('\n').find((l) => l.startsWith('| גרסת ספרייה'));
  assert.equal(row(buildIssueBody({ ...value, signatureHash: null })), '| גרסת ספרייה | 43\\|x |');
  assert.ok(row(buildMergeComment(value)));
  const old = { ...value, libraryVersion: undefined };
  assert.equal(row(buildIssueBody({ ...old, signatureHash: null })), undefined);
  assert.equal(row(buildMergeComment({ ...old, libraryVersion: '' })), undefined);
});

// ---------------------------------------------------------------- merge decision

test('החלטת איחוד: issue פתוח → תגובה; רק סגורים → חדש עם הקודם האחרון; כלום → חדש', () => {
  const d = (s) => new Date(`2026-09-${s}T00:00:00Z`);
  assert.deepEqual(planPublication([
    { issueNumber: 5, issueState: 'closed', createdAt: d('10') },
    { issueNumber: 7, issueState: 'open', createdAt: d('01'), issueUrl: 'u7' },
  ]), { action: 'comment', issueNumber: 7, issueUrl: 'u7' });
  assert.deepEqual(planPublication([
    { issueNumber: 5, issueState: 'closed', createdAt: d('01') },
    { issueNumber: 9, issueState: 'closed', createdAt: d('12') },
  ]), { action: 'create', previousIssueNumber: 9 });
  assert.deepEqual(planPublication([]), { action: 'create', previousIssueNumber: null });
});

test('גרסת התוכנה: semver עם רכיב רביעי ומספר בנייה; פורמט אחר → null', () => {
  const cmp = (a, b) => compareAppVersions(parseAppVersion(a), parseAppVersion(b));
  assert.equal(cmp('0.9.98.3+99803', '0.9.98+99802'), 1);
  assert.equal(cmp('0.9.98+99802', '0.9.98.0+99802'), 0);
  assert.equal(cmp('0.9.98+99801', '0.9.98+99802'), -1);
  assert.equal(cmp('0.9.98', '0.9.98+99802'), 0);
  assert.equal(cmp('0.10.0+1', '0.9.99+99999'), 1);
  for (const bad of ['unknown', '', null, '0.9.98-beta', 'v0.9.98']) assert.equal(parseAppVersion(bad), null);
});

test('גרסת התוכנה: רכיבים ומספרי בנייה גדולים מושווים ללא אובדן דיוק', () => {
  const cmp = (a, b) => compareAppVersions(parseAppVersion(a), parseAppVersion(b));
  assert.equal(cmp('1.0.0+9007199254740993', '1.0.0+9007199254740992'), 1);
  assert.equal(cmp('9007199254740993.0', '9007199254740992.99999999999999999999'), 1);
  assert.equal(cmp('01.000.2+0003', '1.0.2+3'), 0);
});

test('החלטת איחוד: issue סגור — גרסה שאינה חדשה מהמקושרות → צירוף שקט; חדשה או לא ידועה → חדש עם "קודם"', () => {
  const d = (s) => new Date(`2026-09-${s}T00:00:00Z`);
  const related = [
    { issueNumber: 5, issueState: 'closed', issueStateReason: 'completed', appVersion: '0.9.90+99000', createdAt: d('01') },
    { issueNumber: 9, issueState: 'closed', issueStateReason: 'not_planned', appVersion: '0.9.98+99802', createdAt: d('10'), issueUrl: 'u9' },
    { issueNumber: 9, issueState: 'closed', issueStateReason: 'not_planned', appVersion: '0.9.98.3+99803', createdAt: d('12') },
  ];
  const suppress = { action: 'suppress', issueNumber: 9, issueUrl: 'u9', issueStateReason: 'not_planned' };
  assert.deepEqual(planPublication(related, '0.9.98.3+99803'), suppress);
  assert.deepEqual(planPublication(related, '0.9.97+99700'), suppress);
  assert.deepEqual(planPublication(related, '0.9.98.4+99804'), { action: 'create', previousIssueNumber: 9 });
  assert.deepEqual(planPublication(related, 'unknown'), { action: 'create', previousIssueNumber: 9 });
  assert.deepEqual(planPublication(related), { action: 'create', previousIssueNumber: 9 });
  // גרסאות המקושרים לא ידועות → אין למה להשוות
  assert.deepEqual(planPublication(related.map((r) => ({ ...r, appVersion: 'unknown' })), '0.9.90'), { action: 'create', previousIssueNumber: 9 });
  // סגור בלי סיבת סגירה (נמחק/ננעל) → חדש
  assert.deepEqual(planPublication(related.map((r) => ({ ...r, issueStateReason: null })), '0.9.90'), { action: 'create', previousIssueNumber: 9 });
  // תקיעה עם פריימי מנוע בלבד (גם חבילה מופרדת ברווחים) → חדש; פריים של app.so → צירוף שקט
  const engine = { exceptionType: 'AppHang', frames: ['flutter_windows.dll+0x1a2b', 'FLUTTER_WINDOWS.DLL+0x10 flutter_windows.dll+0x20'] };
  assert.equal(isGenericHangSignature(engine), true);
  assert.deepEqual(planPublication(related, '0.9.90', engine), { action: 'create', previousIssueNumber: 9 });
  const precise = { exceptionType: 'AppHang', frames: ['flutter_windows.dll+0x10 app.so+0x99'] };
  assert.equal(isGenericHangSignature(precise), false);
  assert.deepEqual(planPublication(related, '0.9.90', precise), suppress);
  assert.equal(isGenericHangSignature({ exceptionType: 'StateError', frames: ['flutter_windows.dll+0x1'] }), false);
  // לולאת ההודעות של קובץ ההפעלה בלבד → גנרית; גם issue פתוח עם אותה חתימה לא מקבל אותה כתגובה
  const idle = { exceptionType: 'AppHang', frames: ['otzaria.exe+0x17cb6', 'otzaria.exe+0x26539'] };
  assert.equal(isGenericHangSignature(idle), true);
  assert.equal(isShortRunnerHangSignature(idle), true);
  const withOpen = [...related, { issueNumber: 11, issueState: 'open', appVersion: '1.0.0', createdAt: d('02'), issueUrl: 'u11' }];
  assert.deepEqual(planPublication(withOpen, '0.9.90', idle), { action: 'create', previousIssueNumber: 9 });
  assert.deepEqual(planPublication(withOpen.filter((r) => r.issueState === 'open'), '0.9.90', idle), { action: 'create', previousIssueNumber: null });
  // פריימי מנוע בלבד עדיין מצטרפים ל-issue פתוח: המחסנית המלאה ספציפית מספיק לתגובה
  assert.equal(isShortRunnerHangSignature(engine), false);
  assert.deepEqual(planPublication(withOpen, '0.9.90', engine), { action: 'comment', issueNumber: 11, issueUrl: 'u11' });
  // קוד נייטיב של ה-runner (יותר מלולאת ההודעות), חתימה מעורבת או ריקה אינם לולאת ההודעות
  assert.equal(isGenericHangSignature({ exceptionType: 'AppHang', frames: ['otzaria.exe+0x1 otzaria.exe+0x2 otzaria.exe+0x3'] }), false);
  assert.equal(isGenericHangSignature({ exceptionType: 'AppHang', frames: ['otzaria.exe+0x1', 'flutter_windows.dll+0x2'] }), false);
  assert.equal(isShortRunnerHangSignature({ exceptionType: 'AppHang', frames: [] }), false);
  assert.equal(isGenericHangSignature({ exceptionType: 'AppHang', frames: [] }), true);
  assert.equal(isGenericHangSignature({ exceptionType: 'AppHang', frames: [' '] }), false);
  // issue פתוח קודם לכל השוואת גרסאות
  assert.deepEqual(planPublication([...related, { issueNumber: 11, issueState: 'open', appVersion: '1.0.0', createdAt: d('02'), issueUrl: 'u11' }], '0.9.90'),
    { action: 'comment', issueNumber: 11, issueUrl: 'u11' });
});

test('חתימת runner קצרה: רק כתובות של אוצריא וקישור קודם רק ל-issue שידוע כסגור', () => {
  const hang = (...frames) => ({ exceptionType: 'AppHang', frames });
  const idle = hang('OTZARIA.EXE+0x13156 otzaria.exe+0x2099a');
  assert.equal(isShortRunnerHangSignature(idle), true);
  assert.equal(isShortRunnerHangSignature(hang('otzaria.exe+0x1')), true);
  assert.equal(isShortRunnerHangSignature(hang('otzaria.exe+')), false);
  assert.equal(isShortRunnerHangSignature(hang('otzaria.exe+0x1', 'launcher.exe+0x2')), false);
  assert.equal(isShortRunnerHangSignature(hang('launcher.exe+0x1')), false);
  const related = [
    { issueNumber: 1, issueState: 'closed', createdAt: new Date('2026-11-01') },
    { issueNumber: 2, issueState: 'closed', createdAt: new Date('2026-11-02') },
    { issueNumber: 3, issueState: 'open', createdAt: new Date('2026-11-03') },
    { issueNumber: 4, issueState: null, createdAt: new Date('2026-11-04') },
  ];
  assert.deepEqual(planPublication(related, '0.9.90', idle), { action: 'create', previousIssueNumber: 2 });
  assert.deepEqual(planPublication(related.slice(2), '0.9.90', idle), { action: 'create', previousIssueNumber: null });
});

test('גרסה מרבית: דיווח בלי בנייה אינו מסתיר את הבנייה המרבית הידועה, בלי תלות בסדר', () => {
  for (const versions of [
    ['0.9.98', '0.9.98+99802', '0.9.98+99801'],
    ['0.9.98+99802', '0.9.98', '0.9.98+99801'],
    ['0.9.98+99801', '0.9.98', '0.9.98+99802'],
  ]) {
    const related = versions.map((appVersion, i) => ({
      issueNumber: 9, issueState: 'closed', issueStateReason: 'completed', appVersion,
      createdAt: new Date(2026, 8, 10 - i),
    }));
    assert.deepEqual(planPublication(related, '0.9.98+99803'), { action: 'create', previousIssueNumber: 9 });
    for (const version of ['0.9.98', '0.9.98+99801', '0.9.98+99802']) {
      assert.equal(planPublication(related, version).action, 'suppress');
    }
    // ליבת גרסה חדשה גוברת גם בלי בנייה, על פני בנייה גבוהה של ליבה ישנה.
    related.push({ ...related[0], appVersion: '0.9.99', createdAt: new Date(2026, 8, 1) });
    assert.equal(planPublication(related, '0.9.99+1').action, 'suppress');
  }
});

// ---------------------------------------------------------------- state change

test('מיילי סגירה: רק עם מייל, לא הוסר, לא קיבל; מייל אחד לכל כתובת', () => {
  const plan = planClosureNotifications([
    { reportId: 'a', reporterEmail: 'x@y.com' },
    { reportId: 'b', reporterEmail: 'X@y.com' },
    { reportId: 'c', reporterEmail: null },
    { reportId: 'd', reporterEmail: 'z@y.com', unsubscribed: true },
    { reportId: 'e', reporterEmail: 'w@y.com', notifiedClosedAt: new Date() },
    { reportId: 'f', reporterEmail: 'v@y.com' },
  ]);
  assert.deepEqual(plan.map((g) => [g.email, g.reports.map((r) => r.reportId)]), [['x@y.com', ['a', 'b']], ['v@y.com', ['f']]]);
});

test('מיילי סגירה: כתובת שמורה עם סימוני כיוון נשלחת נקייה ומאוחדת עם אותה כתובת', () => {
  const wrapped = `${String.fromCodePoint(0x202b)}x@y.com${String.fromCodePoint(0x202c)}`;
  const plan = planClosureNotifications([{ reportId: 'a', reporterEmail: wrapped }, { reportId: 'b', reporterEmail: 'x@y.com' }]);
  assert.deepEqual(plan.map((g) => [g.email, g.reports.map((r) => r.reportId)]), [['x@y.com', ['a', 'b']]]);
});

test('מייל סגירה: התשובה אליו הולכת לדיווח הראשון שנפתח כרגיל, לא לדיווח שעוד בבדיקה או שלא נפתח', () => {
  const r = (reportId, state) => ({ reportId, ...(state === undefined ? {} : { triage: { state } }) });
  assert.equal(closureReplyReport([r('a'), r('b')]).reportId, 'a');
  // דיווח ישן (לפני הבדיקה האוטומטית) ודיווחים שהבדיקה פתחה, או שנפתחו אחרי deadline / בכפייה
  for (const state of [null, 'opened', 'timeout', 'forced']) assert.equal(closureReplyReport([r('a', state)]).reportId, 'a');
  assert.equal(closureReplyReport([r('held', 'held'), r('pending', 'pending'), r('c', 'opened')]).reportId, 'c');
  assert.equal(closureReplyReport([r('held', 'held'), r('pending', 'pending')]), null);
  assert.equal(closureReplyReport([]), null);
  assert.equal(closureReplyReport(undefined), null);
});

test('תגובת הסגירה: האחרונה של מי שסגר, בחלון שלפני הסגירה, בלי הערות HTML', () => {
  const close = { closedAt: '2026-10-20T12:00:00Z', closedBy: 'maint' };
  const c = (author, created_at, body) => ({ author, created_at, body });
  assert.equal(pickClosingComment([
    c('maint', '2026-10-20T11:30:00Z', 'ישנה מדי'),
    c('maint', '2026-10-20T11:58:00Z', 'קודמת'),
    c('maint', '2026-10-20T11:59:59Z', 'תוקן בגרסה 2.5 <!-- app-signature: abc -->'),
    c('otzaria-bot', '2026-10-20T12:00:00Z', 'תגובת בוט'),
    c('maint', '2026-10-20T12:05:00Z', 'אחרי הסגירה'),
  ], close), 'תוקן בגרסה 2.5');
  assert.equal(pickClosingComment([c('other', '2026-10-20T11:59:59Z', 'לא של הסוגר')], close), null);
  assert.equal(pickClosingComment([c('maint', '2026-10-20T11:59:59Z', '<!-- רק הערה -->')], close), null);
  assert.equal(pickClosingComment([c('maint', '2026-10-20T11:59:59Z', 'x')], { closedAt: null, closedBy: 'maint' }), null);
  assert.equal(pickClosingComment([c('maint', '2026-10-20T11:59:59Z', 'x')], { ...close, closedBy: null }), null);
  const long = pickClosingComment([c('maint', '2026-10-20T11:59:59Z', 'א'.repeat(CLOSING_COMMENT_MAX_CHARS + 50))], close);
  assert.equal(long.length, CLOSING_COMMENT_MAX_CHARS + 1);
  assert.ok(long.endsWith('…'));
});

test('סיבת סגירה → סוג טקסט', () => {
  assert.equal(closureKind('completed'), 'completed');
  assert.equal(closureKind('not_planned'), 'not_planned');
  assert.equal(closureKind('duplicate'), 'duplicate');
  assert.equal(closureKind(null), 'other');
  assert.equal(closureKind('reopened'), 'other');
  for (const k of ['completed', 'not_planned', 'duplicate', 'other']) assert.ok(CLOSURE_TEXT_HE[k]);
});

// ---------------------------------------------------------------- unsubscribe + config + roles

test('טוקן הסרה: אימות, זיוף נדחה, סוד אחר נדחה', () => {
  const t = createUnsubscribeToken('rep-1', 's3cret');
  assert.equal(verifyUnsubscribeToken(t, 's3cret'), 'rep-1');
  assert.equal(verifyUnsubscribeToken(t, 'other'), null);
  const forged = `${Buffer.from('rep-2').toString('base64url')}.${t.split('.')[1]}`;
  assert.equal(verifyUnsubscribeToken(forged, 's3cret'), null);
  assert.equal(verifyUnsubscribeToken('garbage', 's3cret'), null);
  assert.equal(verifyUnsubscribeToken(t, null), null);
  assert.match(buildUnsubscribeUrl('https://otzaria.org/', 'rep-1', 's3cret'), /^https:\/\/otzaria\.org\/api\/app-reports\/unsubscribe\?token=/);
});

test('config: ריפו קבוע בקוד, סוד ההסרה הוא NEXTAUTH_SECRET בלבד', () => {
  const c = getAppReportsConfig({ NEXTAUTH_SECRET: 'n', APP_REPORTS_GITHUB_REPO: 'other/repo' });
  assert.equal(c.repo, 'Otzaria/otzaria');
  assert.equal(c.unsubscribeSecret, 'n');
  assert.equal(c.githubToken, null);
  assert.equal(getAppReportsConfig({ APP_REPORTS_UNSUBSCRIBE_SECRET: 'u' }).unsubscribeSecret, null);
  assert.equal(getAppReportsConfig({}).unsubscribeSecret, null);
});

test('תפקיד מפתח: גישה לדיווחים בלבד, לא חלק מ-ALL_ADMIN_ROLES', () => {
  assert.equal(hasAppReportsAccess('developer'), true);
  assert.equal(hasAppReportsAccess('admin'), true);
  assert.equal(hasAppReportsAccess('admin_books'), false);
  assert.equal(ALL_ADMIN_ROLES.includes('developer'), false);
  assert.equal(ROLE_LABELS.developer, 'מפתח');
});

test('חתימת webhook: רק HMAC-SHA256 של הגוף המדויק עם הסוד הנכון', () => {
  const body = Buffer.from('{"action":"closed"}');
  const sign = (secret, data = body) => `sha256=${crypto.createHmac('sha256', secret).update(data).digest('hex')}`;
  assert.equal(verifyGithubSignature(body, sign('s3cret'), 's3cret'), true);
  assert.equal(verifyGithubSignature(body, sign('other'), 's3cret'), false);
  assert.equal(verifyGithubSignature(Buffer.from('{"action":"reopened"}'), sign('s3cret'), 's3cret'), false);
  assert.equal(verifyGithubSignature(body, sign('s3cret').replace('sha256=', 'sha1='), 's3cret'), false);
  assert.equal(verifyGithubSignature(body, 'sha256=short', 's3cret'), false);
  assert.equal(verifyGithubSignature(body, null, 's3cret'), false);
  assert.equal(verifyGithubSignature(body, sign(''), ''), false);
  assert.equal(getAppReportsConfig({ APP_REPORTS_WEBHOOK_SECRET: ' x ' }).webhookSecret, 'x');
  assert.equal(getAppReportsConfig({}).webhookSecret, null);
  // טוקן יחיד: אותו טוקן שהאתר כותב בו לספרייה, בלי עקיפה ייעודית
  assert.equal(getAppReportsConfig({ DICTA_LIBRARY_GITHUB_TOKEN: 'shared' }).githubToken, 'shared');
  assert.equal(getAppReportsConfig({ APP_REPORTS_GITHUB_TOKEN: 'own' }).githubToken, null);
  assert.equal(getAppReportsConfig({}).githubToken, null);
});

// ---------------------------------------------------------------- images

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9]);
const GIF = GIF89A;
const img = (buf, over = {}) => ({ fileName: 'shot.png', mimeType: 'image/png', data: buf.toString('base64'), ...over });
const withImages = (images) => manual({ attachments: { images } });

test('תמונות: PNG, JPEG ו-GIF נקלטים; הסוג נקבע לפי הבתים ולא לפי ההצהרה', async () => {
  const r = await validateAppReport(withImages([
    img(PNG),
    img(JPEG, { fileName: 'b.jpg', mimeType: 'image/png' }),
    img(GIF, { fileName: '', mimeType: 'image/png' }),
  ]));
  assert.equal(r.ok, true);
  assert.deepEqual(r.value.images.map((i) => [i.mimeType, i.fileName]), [['image/png', 'shot.png'], ['image/jpeg', 'b.jpg'], ['image/gif', 'image-3.gif']]);
  assert.deepEqual(r.value.images[0].buffer, PNG);
  assert.deepEqual((await validateAppReport(manual())).value.images, []);
});

test('תמונות: קובץ שאינו PNG/JPEG/GIF, base64 פגום, חריגה בכמות ובגודל → 422', async () => {
  const cases = [
    [[img(Buffer.from('<svg/>'))], 'attachments.images[0]'],
    [[img(PNG, { data: '@@@' })], 'attachments.images[0]'],
    [[{ fileName: 'x.png' }], 'attachments.images[0]'],
    [Array.from({ length: MAX_IMAGES + 1 }, () => img(PNG)), 'attachments.images'],
    [[img(Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE_BYTES)]))], 'attachments.images[0]'],
    ['not-an-array', 'attachments.images'],
  ];
  for (const [images, field] of cases) {
    const r = await validateAppReport(withImages(images));
    assert.equal(r.ok, false, field);
    assert.equal(r.status, 422);
    assert.equal(r.field, field);
  }
});

test('GIF: both complete headers accepted; truncated and invalid headers rejected', async () => {
  for (const buffer of [GIF87A, GIF89A, ANIMATED_GIF]) {
    assert.equal(sniffImageType(buffer), 'image/gif');
    const r = await validateAppReport(withImages([img(buffer, { fileName: '', mimeType: 'image/png' })]));
    assert.equal(r.ok, true);
    assert.equal(r.value.images[0].mimeType, 'image/gif');
    assert.equal(r.value.images[0].fileName, 'image-1.gif');
    assert.deepEqual(r.value.images[0].buffer, buffer);
  }
  const invalid = [
    ...Array.from({ length: 6 }, (_, length) => GIF89A.subarray(0, length)),
    Buffer.from('GIF8xxnot-an-image'),
    Buffer.from('GIF88a'),
    Buffer.from('GIF89b'),
    Buffer.from([0x47, 0x49, 0x46, 0x38, 0xb9, 0x61]),
  ];
  for (const buffer of invalid) {
    assert.equal(sniffImageType(buffer), null);
    const r = await validateAppReport(withImages([img(buffer)]));
    assert.equal(r.ok, false);
    assert.equal(r.status, 422);
    assert.equal(r.field, 'attachments.images[0]');
  }
});

test('תמונות: שם הקובץ מנוקה מנתיב ומתווי בקרה; שם ריק מקבל ברירת מחדל', async () => {
  const r = await validateAppReport(withImages([img(PNG, { fileName: 'C:\\Users\\dani\\a"b\u0001.png' }), img(JPEG, { fileName: '' })]));
  assert.deepEqual(r.value.images.map((i) => i.fileName), ['ab.png', 'image-2.jpg']);
});

test('תמונות: זיהוי סוג לפי חתימה ותקרת הגוף מכילה את המכסה המקודדת', () => {
  assert.equal(sniffImageType(PNG), 'image/png');
  assert.equal(sniffImageType(JPEG), 'image/jpeg');
  assert.equal(sniffImageType(GIF), 'image/gif');
  assert.equal(sniffImageType(Buffer.from([0x89, 0x50])), null);
  assert.ok(MAX_BODY_BYTES > Math.ceil((3 * MAX_IMAGE_BYTES) / 3) * 4);
});

test('issue: צילומי המסך מוטמעים בגוף ובתגובה מהקישור הציבורי', async () => {
  const tokens = ['a'.repeat(32), 'b'.repeat(32)];
  const value = { ...(await validateAppReport(manual())).value, fileIds: { images: tokens.map((publicToken) => ({ publicToken })) } };
  const body = buildIssueBody(value);
  assert.match(body, /### צילומי מסך/);
  assert.ok(body.includes(`![צילום מסך 1](https://otzaria.org/api/app-reports/images/${tokens[0]})`));
  assert.ok(body.includes(`![צילום מסך 2](https://otzaria.org/api/app-reports/images/${tokens[1]})`));
  assert.ok(buildMergeComment(value).includes(`/api/app-reports/images/${tokens[1]})`));
  assert.doesNotMatch(buildIssueBody((await validateAppReport(manual())).value), /צילומי מסך/);
});

// ---------------------------------------------------------------- minidump
const DUMP = Buffer.concat([Buffer.from('MDMP', 'latin1'), Buffer.from([0x93, 0xa7, 0, 0]), Buffer.alloc(64, 7)]);
const withDump = (minidump) => crash({ attachments: { minidump } });

test('minidump: גולמי או gzip נשמר פתוח, שם בלי נתיב וסיומת gz', async () => {
  const raw = await validateAppReport(withDump({ fileName: 'C:\\Users\\dani\\.sentry-native\\reports\\a"b.dmp', data: DUMP.toString('base64') }));
  assert.equal(raw.ok, true);
  assert.deepEqual(raw.value.minidump.buffer, DUMP);
  assert.equal(raw.value.minidump.fileName, 'ab.dmp');

  const gz = await validateAppReport(withDump({ fileName: 'x.dmp.gz', data: zlib.gzipSync(DUMP).toString('base64') }));
  assert.deepEqual(gz.value.minidump.buffer, DUMP);
  assert.equal(gz.value.minidump.fileName, 'x.dmp');
  assert.equal((await validateAppReport(withDump({ data: DUMP.toString('base64') }))).value.minidump.fileName, 'crash.dmp');
  assert.equal((await validateAppReport(crash())).value.minidump, null);
});

test('minidump: קלט פגום או גדול מדי → 422 על השדה', async () => {
  const huge = Buffer.concat([DUMP, Buffer.alloc(MAX_MINIDUMP_BYTES)]);
  const cases = [
    'not-an-object',
    { fileName: 'a.dmp' },
    { data: '@@@' },
    { data: Buffer.from('PNG..not a dump').toString('base64') },
    { data: Buffer.from([0x1f, 0x8b, 1, 2, 3]).toString('base64') },
    { data: zlib.gzipSync(huge).toString('base64') },
    { data: 'A'.repeat(Math.ceil(MAX_MINIDUMP_BYTES / 3) * 4 + 4) },
    { data: 'A'.repeat(Math.ceil(MAX_MINIDUMP_INPUT_BYTES / 3) * 4 + 4) },
  ];
  for (const minidump of cases) {
    const r = await validateAppReport(withDump(minidump));
    assert.equal(r.ok, false, JSON.stringify(minidump).slice(0, 60));
    assert.equal(r.field, 'attachments.minidump');
  }
});

test('minidump: תקרת הגוף מכילה dump מקודד לצד צילומי המסך, והוא לא משנה את טביעת התוכן', async () => {
  assert.ok(MAX_BODY_BYTES > Math.ceil(MAX_MINIDUMP_INPUT_BYTES / 3) * 4 + Math.ceil(MAX_IMAGES_TOTAL_BYTES / 3) * 4);
  const a = (await validateAppReport(crash())).value;
  const b = (await validateAppReport(withDump({ data: DUMP.toString('base64') }))).value;
  assert.equal(computeContentHash(a), computeContentHash(b));
  assert.doesNotMatch(buildIssueBody(b), /minidump|\.dmp/i);
});

test('minidump: dump בתקרת הגודל מתקבל גם כש-gzip מגדיל אותו', async () => {
  const dump = randomBytes(MAX_MINIDUMP_BYTES);
  dump.write('MDMP');
  const gzip = zlib.gzipSync(dump);
  assert.ok(gzip.length > MAX_MINIDUMP_BYTES);
  assert.ok(gzip.length <= MAX_MINIDUMP_INPUT_BYTES);
  for (const buffer of [dump, gzip]) {
    const result = await validateAppReport(withDump({ data: buffer.toString('base64') }));
    assert.equal(result.ok, true);
    assert.deepEqual(result.value.minidump.buffer, dump);
  }
});

test('minidump: פתיחת gzip מאפשרת ל-event loop להתקדם', async () => {
  const dump = Buffer.alloc(MAX_MINIDUMP_BYTES);
  dump.write('MDMP');
  const input = withDump({ data: zlib.gzipSync(dump).toString('base64') });
  let yielded = false;
  const tick = new Promise((resolve) => setImmediate(() => { yielded = true; resolve(); }));
  try {
    const result = await validateAppReport(input);
    assert.equal(result.ok, true);
    assert.equal(yielded, true, 'gzip decompression blocked the event loop');
  } finally {
    await tick;
  }
});

test('אחראים לפי תגית: ברירת מחדל linker, תגית עם נקודתיים, ערך ריק מבטל', () => {
  assert.deepEqual(getAppReportsConfig({}).triageLabelAssignees, { linker: 'Y-PLONI' });
  assert.deepEqual(labelAssignees(' linker : a , area:reader:b, bad, :c, d:'), { linker: 'a', 'area:reader': 'b' });
  assert.deepEqual(getAppReportsConfig({ APP_REPORTS_TRIAGE_LABEL_ASSIGNEES: '' }).triageLabelAssignees, {});
});
