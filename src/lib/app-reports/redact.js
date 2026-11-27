/**
 * הגנה שנייה לפני פרסום ציבורי: הלקוח כבר הסיר מידע אישי, כאן מסירים שוב
 * מיילים, שמות משתמש בנתיבים, טלפונים, שמות מחשב, כתובות IP ציבוריות וטוקנים.
 * ההחלפה שומרת על מבנה הטקסט (הנתיב נשאר קריא, רק שם המשתמש מוחלף).
 */
const EMAIL_RE = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,24}/g;

// פרופילים כלליים שאינם מזהים אדם
const GENERIC_PROFILES = /^(public|default|default user|all users|shared|<user>|%[^%]+%|\$\w+|\{\w+\})$/i;

// X:\Users\<name>\ , X:/Users/<name>/ , ובצורה מוברחת (\\). השם יכול להכיל רווחים כשאחריו בא
// מפריד מאותו סוג כמו בתחילית, כדי שמפריד אחר בהמשך המשפט לא יבלע את הטקסט שבדרך.
const WIN_USER_PATH_RE = /([A-Za-z]:(\\{1,2}|\/)Users\2)([^\\/\r\n"'`|<>:*?]{1,64}(?=\2)|[^\s\\/"'`|<>:*?,;)\]]{1,64})/gi;
// גם בתוך file:/// ואחרי תחילית עברית ("ב-/home/..."), אבל לא כחלק מנתיב בכתובת אתר
const UNIX_HOME_RE = /(?<![\w.~%])(\/(?:home|Users)\/)([A-Za-z0-9._-]{1,64})/g;

// 05X-XXXXXXX, 0X-XXXXXXX, 07X-XXXXXXX, +972 ... / 00972 ..., בלי להיצמד לספרות/נקודות (גרסאות)
const PHONE_RE = /(?<![\w.+])(?:(?:\+|00)972[-\s]?(?:5\d|[2-489]|7\d)|0(?:5\d|[2-489]|7\d))(?:[-\s]?\d){7}(?!\w|\.\d)/g;
const HOST_RE = /\b(?:DESKTOP|LAPTOP|WIN)-[A-Z0-9]{5,15}\b/g;
const IPV4_RE = /(?<![\w.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\w.])/g;
const TOKEN_RE = /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AIza[0-9A-Za-z_-]{35}|sk-[A-Za-z0-9_-]{20,}|xox[abpr]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g;
// הסימונים שההשמטה משאירה בטקסט
export const REDACTION_PLACEHOLDER_RE = /<(?:email|user|phone|host|ip|token)>/g;
const BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/-]{20,}=*/g;

function isPublicIpv4(octets, before) {
  const [a, b] = octets.map(Number);
  if (octets.some((o) => Number(o) > 255)) return false;
  if (/(?:\bv|version|ver\.?|גרסה)\s*$/i.test(before)) return false; // מספר גרסה
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if ((a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254)) return false;
  return true;
}

export function redactEmails(text) {
  return String(text ?? '').replace(EMAIL_RE, '<email>');
}

/** השמטת כל סוגי המידע האישי המוכרים. אידמפוטנטי. */
export function redactPersonalData(text) {
  return redactEmails(text)
    .replace(TOKEN_RE, '<token>')
    .replace(BEARER_RE, '$1<token>')
    .replace(WIN_USER_PATH_RE, (m, prefix, _sep, name) => (GENERIC_PROFILES.test(name.trim()) ? m : `${prefix}<user>`))
    .replace(UNIX_HOME_RE, (m, prefix, name) => (GENERIC_PROFILES.test(name) ? m : `${prefix}<user>`))
    .replace(HOST_RE, '<host>')
    .replace(PHONE_RE, '<phone>')
    .replace(IPV4_RE, (m, a, b, c, d, offset, whole) => (isPublicIpv4([a, b, c, d], whole.slice(Math.max(0, offset - 12), offset)) ? '<ip>' : m));
}
