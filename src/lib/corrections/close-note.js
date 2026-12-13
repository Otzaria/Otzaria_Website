/**
 * הערת הסגירה של מנהל הספרייה ב-PR של תיקון: מה הוא כתב (סיווג לפי הנוסח בלבד), ואילו קומיטים היא מצטטת.
 * ההערה לעולם אינה ראיה לבדה: היא רק מצביעה על קומיט, והתוכן שלו נבדק (commit-evidence.js). טהור.
 */

// אותו סיווג כמו בחקירה של 27.11 (scripts/classify_comments.py), לפי נוסח ההערה בלבד.
const NOTE_SHA = /(?<![0-9a-f])[0-9a-f]{9}(?![0-9a-f])/g;
export function classifyCloseNote(body) {
  if (body == null) return 'no_comment';
  const b = String(body).trim();
  if (/^(לא שולב|נדחה|לא נקלט|לא הוחל|לא למזג)/.test(b)) return 'rejected';
  if (/^התיקון "[^"]+" נדחה/.test(b)) return 'partial';
  if (/חלקית|למעט|חוץ מ|בצורה מתוקנת|בניסוח|תוקן ידנית|בלי הרווח הכפול/.test(b)) return 'partial';
  if (/תיקון חלופי/.test(b)) return 'superseded_by_other_pr';
  if (/קומיט מקומי|יידחף ל-main בקרוב|ייכנס ל-main בקרוב/.test(b)) return 'applied_local_commit';
  if (/כבר (ב-main|ב־main|קיים|נקלט)/.test(b)) return 'already_in_main';
  if (/@[\p{L}\p{N}_]+/u.test(b)) return 'other';
  if (/(?<![0-9a-f])[0-9a-f]{9}(?![0-9a-f])/.test(b) && /נקלט|שולב|הוחל|יושם|תוקן/.test(b)) return 'applied_commit';
  if (/(תוקן ושולב|שולב) ב[־-]main/.test(b)) return 'applied_main_nosha';
  return 'other';
}
/** הקומיטים (9 תווים הקסדצימליים) שההערה מצטטת — הכלל של סקריפט failed-publish. */
export const citedCommits = (body) => [...new Set(String(body ?? '').match(NOTE_SHA) || [])];
/** סיווגים שבהם מנהל הספרייה כתב שהתיקון נקלט (במלואו). */
export const ABSORBED_NOTES = Object.freeze(['applied_commit', 'applied_local_commit', 'already_in_main', 'applied_main_nosha']);

// קידומת של sha (7–40 תווים) — לחיפוש הקומיט שההערה מצביעה עליו; רק מסדר את סדר הבדיקה, לעולם אינו ראיה.
const COMMIT_REF = /(?<![0-9A-Za-z])[0-9a-f]{7,40}(?![0-9A-Za-z])/g;
export const commitRefs = (body) => [...new Set(String(body ?? '').match(COMMIT_REF) || [])];
