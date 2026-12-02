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
const WIN_USER_PATH_RE = /([A-Za-z]:(\\{1,2}|\/)Users\2)([^\\/\r\n"`|<>:*?]+(?=\2)|[^\s\\/"'`|<>:*?,;)\]]+)/gi;
// גם בתוך file:/// ואחרי תחילית עברית ("ב-/home/..."), אבל לא כחלק מנתיב בכתובת אתר
const UNIX_HOME_RE = /(?<![\w.~%])(\/(?:home|Users)\/)([^\\/\r\n"`|<>:*?]+(?=\/)|[^\s\\/"'`|<>:*?,;)\]]+)/g;

// 05X-XXXXXXX, 0X-XXXXXXX, 07X-XXXXXXX, +972 ... / 00972 ..., בלי להיצמד לספרות/נקודות (גרסאות)
const PHONE_RE = /(?<![\w.+])(?:(?:\+|00)972[-\s]?(?:5\d|[2-489]|7\d)|0(?:5\d|[2-489]|7\d))(?:[-\s]?\d){7}(?!\w|\.\d)/g;
// (050) 123-4567 וגם 972501234567 (בלי +, בלי מפרידים)
const PHONE_PAREN_RE = /(?<![\w.+])\(0(?:5\d|[2-489]|7\d)\)[-\s]?\d(?:[-\s]?\d){6}(?!\w|\.\d)/g;
const PHONE_INTL_BARE_RE = /(?<![\w.+])9725\d{8}(?!\w|\.\d)/g;
// כתובת MAC מלאה (שישה זוגות הקסה)
const MAC_RE = /(?<![\w:-])(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}(?![\w:-])/g;
// user:pass@ בתוך כתובת (https://, mongodb://...) - לפני הסרת מיילים
const URL_CREDS_RE = /(\b[A-Za-z][A-Za-z0-9+.-]{1,20}:\/\/)[^\s/@:]{1,64}:[^\s/@]{1,128}@/g;
const HOST_RE = /\b(?:DESKTOP|LAPTOP|WIN)-[A-Z0-9]{5,15}\b/gi;
const WINDOWS_ARCH = /^win-(?:arm32|arm64|amd64)$/;
const IPV4_RE = /(?<![\w.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\w.])/g;
const TOKEN_RE = /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AIza[0-9A-Za-z_-]{35}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|glpat-[A-Za-z0-9_-]{20,}|xox[abpr]-[A-Za-z0-9-]{10,})/g;
const JWT_CHUNK_RE = /[A-Za-z0-9_.-]+/g;
// הסימונים שההשמטה משאירה בטקסט
export const REDACTION_PLACEHOLDER_RE = /<(?:email|user|phone|host|ip|token)>/g;
const BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/-]{20,}=*/gi;

// Consume each maximal chunk once. Retrying an unbounded JWT regex at every "eyJ"
// in a long, hyphenated string with no dots causes quadratic backtracking.
function redactJwtChunk(chunk) {
  if (!chunk.includes('eyJ')) return chunk;
  const parts = chunk.split('.');
  const result = [];
  for (let i = 0; i < parts.length; i += 1) {
    const header = parts[i].match(/\beyJ[A-Za-z0-9_-]{10,}$/);
    if (header && parts[i + 1]?.length >= 10 && parts[i + 2]?.length >= 10) {
      result.push(`${parts[i].slice(0, header.index)}<token>`);
      i += 2;
    } else result.push(parts[i]);
  }
  return result.join('.');
}

function isPublicIpv4(octets, before) {
  const [a, b] = octets.map(Number);
  if (octets.some((o) => Number(o) > 255)) return false;
  if (/(?:\bv|version|ver\.?|גרסה)\s*:?\s*$/i.test(before)) return false; // מספר גרסה
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if ((a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254)) return false;
  return true;
}

function isNumericVersion(text) {
  const main = text.split(/[-+]/, 1)[0];
  const suffix = text.slice(main.length);
  const parts = main.split('.');
  return parts.length >= 2 && parts.length <= 4 && parts.every((part) => /^\d+$/.test(part))
    && (!suffix || /^[-+][A-Za-z0-9.-]+$/.test(suffix));
}

export function redactEmails(text) {
  return String(text ?? '').replace(EMAIL_RE, '<email>');
}

/** השמטת כל סוגי המידע האישי המוכרים. אידמפוטנטי. */
export function redactPersonalData(text, { versionField = false } = {}) {
  // A numeric value from a known version field is not an IP address. Other contents of
  // these fields still pass through all redactors, including IPs embedded in prose.
  const numericVersion = versionField && isNumericVersion(String(text ?? ''));
  return redactEmails(String(text ?? '').replace(URL_CREDS_RE, '$1<token>@'))
    .replace(TOKEN_RE, '<token>')
    .replace(JWT_CHUNK_RE, redactJwtChunk)
    .replace(BEARER_RE, '$1<token>')
    .replace(WIN_USER_PATH_RE, (m, prefix, _sep, name) => (GENERIC_PROFILES.test(name.trim()) ? m : `${prefix}<user>`))
    .replace(UNIX_HOME_RE, (m, prefix, name) => (GENERIC_PROFILES.test(name.trim()) ? m : `${prefix}<user>`))
    .replace(HOST_RE, (host) => (WINDOWS_ARCH.test(host) ? host : '<host>'))
    .replace(PHONE_RE, '<phone>')
    .replace(PHONE_PAREN_RE, '<phone>')
    .replace(PHONE_INTL_BARE_RE, '<phone>')
    .replace(MAC_RE, '<host>')
    .replace(IPV4_RE, (m, a, b, c, d, offset, whole) => (!numericVersion && isPublicIpv4([a, b, c, d], whole.slice(Math.max(0, offset - 20), offset)) ? '<ip>' : m));
}
