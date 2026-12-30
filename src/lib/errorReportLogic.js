import crypto from 'crypto';
import { normalizeEmailInput, validateEmail } from './validation-utils.js';
import { computeNewLine } from './corrections/payload.js';
import { computeContentDigest, ocj1Digest } from './corrections/ocj1.js';
import { LINK_PROBLEM_LABELS, linkBelongsToSefaria, linkProblemOf } from './corrections/link-target.js';

// לוגיקה טהורה עבור src/app/api/reportingerrors/route.js — ולידציה, נירמול,
// חישוב טביעת אצבע/נמענים ובניית תוכן המייל. לא תלוי ב-request/response של
// Next ולא מבצע קריאות רשת/DB — כל אלה נשארים בראוט עצמו.

export const REPORTING_ERRORS_RECIPIENT = 'otzaria.200@gmail.com';
export const SEFARIA_ERRORS_RECIPIENT = 'corrections@sefaria.org';
export const DEFAULT_SENDER_EMAIL = 'unknown@otzaria.invalid';

// תקרות אורך לשדות הדיווח. בלעדיהן גוף בקשה ענק נשמר ב-MongoDB ונשלח ב-SMTP
// כמו שהוא (DoS של אחסון/זיכרון, או מיילים בגודל חריג). תוכנת אוצריא שולחת
// שדות קצרים בהרבה מהתקרות האלה, ולכן דיווחים לגיטימיים אינם נפגעים.
export const FIELD_CAPS = {
  subject: 500,
  book_title: 300,
  current_ref: 300,
  selected_text: 10_000,
  error_details: 10_000,
  context_text: 20_000,
  file_path: 1_000,
  source_folder: 200,
};

// חלון מניעת כפילות: לא נשלח תוכן זהה לאותו נמען בתוך פרק זמן זה.
// ברירת מחדל 6 חודשים, ניתן להגדיל דרך משתנה סביבה REPORT_DEDUP_MONTHS.
export const DEDUP_WINDOW_MONTHS = Math.max(6, Number(process.env.REPORT_DEDUP_MONTHS) || 6);

// מיפוי מקורות לכתובות מייל - בהתבסס על error_report_dialog.dart
export const SOURCE_EMAIL_MAPPING = {
  'sefariaToOtzaria': 'corrections@sefaria.org',
  'sefaria': 'corrections@sefaria.org',
  'wikiJewishBooks': 'WikiJewishBooks@gmail.com',
  'wikiSource': 'novartza@gmail.com',
  'Pninim': 'contact@pninim.org',
  'Tashma': 'jewishoffice@gmail.com',
  'Dicta': 'jewishoffice@gmail.com',
  'Ben-Yehuda': 'editor@benyehuda.org',
  'yam-HaHachma': 'y46254625@gmail.com',
};

export function toSafeString(value, fallback = '') {
  const result = String(value ?? '').trim();
  return result || fallback;
}

export function capField(value, maxLen, fallback) {
  return toSafeString(value, fallback).slice(0, maxLen);
}

export function toSafeLineNumber(value) {
  if (Number.isInteger(value) && value > 0) {
    return value;
  }

  const parsed = Number.parseInt(String(value ?? ''), 10);
  if (Number.isInteger(parsed) && parsed > 0) {
    return parsed;
  }

  return 1;
}

export function toSafeIsoDate(value) {
  const date = new Date(value ?? Date.now());
  if (!Number.isNaN(date.getTime())) {
    return date.toISOString();
  }
  return new Date().toISOString();
}

export function extractLibraryVersion(payload) {
  const explicitVersion = String(payload?.library_version ?? '').trim();
  if (explicitVersion) {
    return explicitVersion;
  }

  // codeql[js/polynomial-redos]: errorDetails is public untrusted input; cap its length
  // before regex matching to bound the engine's worst-case work (no legitimate diagnostic
  // text is anywhere near this size).
  const errorDetails = String(payload?.error_details ?? '').slice(0, 5000);
  const match = errorDetails.match(/גרסת\s*ספרי(?:י|')ה\s*:\s*(.+)$/m);
  if (match?.[1]) {
    const version = match[1].trim();
    if (version) {
      return version;
    }
  }

  return 'unknown';
}

export function normalizePayload(payload) {
  const raw = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload
    : {};

  const senderCandidate = normalizeEmailInput(raw.sender_email);
  const senderValidation = validateEmail(senderCandidate);
  const senderEmail = senderValidation.isValid
    ? senderCandidate
    : DEFAULT_SENDER_EMAIL;

  // מזהה הדיווח משמש מפתח upsert ב-MongoDB — מוגבל באורכו כדי שבקשה זדונית
  // לא תוכל לדחוף מפתחות ענקיים לאינדקס/לוגים
  const reportId = toSafeString(
    raw.report_id,
    `missing-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  ).slice(0, 128);

  // תקרות אורך (FIELD_CAPS) — מגבילות גם את מה שנשמר ב-DB וגם את מה שנשלח במייל
  const subject = capField(raw.subject, FIELD_CAPS.subject, 'דיווח טעות ללא נושא');
  const bookTitle = capField(raw.book_title, FIELD_CAPS.book_title, 'לא צוין ספר');
  const currentRef = capField(raw.current_ref, FIELD_CAPS.current_ref, 'לא צוין מיקום');
  const lineNumber = toSafeLineNumber(raw.line_number);
  const selectedText = capField(raw.selected_text, FIELD_CAPS.selected_text, '(לא נשלח טקסט מסומן)');
  const errorDetails = capField(raw.error_details, FIELD_CAPS.error_details, '(לא נשלח פירוט טעות)');
  const contextText = capField(raw.context_text, FIELD_CAPS.context_text, '(לא נשלח טקסט הקשר)');
  const filePath = capField(raw.file_path, FIELD_CAPS.file_path, '(לא נשלח נתיב קובץ)');
  const sourceFolder = capField(raw.source_folder, FIELD_CAPS.source_folder, '(לא נשלחה תיקיית מקור)');
  const createdAt = toSafeIsoDate(raw.created_at);
  const libraryVersion = extractLibraryVersion(raw);

  return {
    report_id: reportId,
    sender_email: senderEmail,
    subject: subject,
    book_title: bookTitle,
    current_ref: currentRef,
    line_number: lineNumber,
    selected_text: selectedText,
    error_details: errorDetails,
    context_text: contextText,
    file_path: filePath,
    source_folder: sourceFolder,
    created_at: createdAt,
    library_version: libraryVersion,
  };
}

export function ensureSmtpConfig() {
  const requiredEnv = [
    'SMTP_HOST',
    'SMTP_PORT',
    'SMTP_USER',
    'SMTP_PASS',
    'SMTP_FROM',
  ];

  const missing = requiredEnv.filter((key) => !process.env[key]);
  return missing;
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// נרמול כתובת מייל להשוואה עקבית (אותיות קטנות, ללא רווחים)
export function normalizeRecipient(email) {
  return String(email ?? '').trim().toLowerCase();
}

// טביעת אצבע (SHA-256) של כל תוכן הדיווח. שינוי בכל אחד מהשדות -> טביעה שונה.
// מטא-דאטה משתנה (מזהה דיווח, שולח, חותמת זמן) אינו נכלל בכוונה.
export function computeContentHash(payload, validatedDigest) {
  if (payload.report_kind === 'link_target') {
    // Occurrence evidence (including the library release) is defined by the wire contract.
    // The intake supplies its own verified digest before legacy display fields are capped.
    return ocj1Digest(['otzaria-report-email', 3, validatedDigest ?? computeContentDigest(payload)]);
  }
  const parts = [
    payload.book_title,
    payload.current_ref,
    payload.line_number,
    payload.selected_text,
    payload.error_details,
    payload.context_text,
    payload.source_folder,
  ].map((value) => String(value ?? '').trim());

  const legacyHash = crypto.createHash('sha256').update(parts.join('\\u0000')).digest('hex');
  if (payload.correction == null) return legacyHash;

  // Display fields are capped; hash the full correction in a fixed field order.
  // JSON preserves accepted UTF-16 code units, including split surrogate contexts.
  const c = payload.correction;
  const offset = c.selectionOffset;
  return crypto.createHash('sha256').update(JSON.stringify([
    'otzaria-report-email', 2, legacyHash,
    c.originalLine, c.originalSelection,
    offset == null ? null : [offset.unit, offset.start, offset.end],
    c.proposedText, c.contextBefore, c.contextAfter, payload.he_ref ?? null,
  ])).digest('hex');
}

// מועד הסף - תוכן שנשלח לפניו נחשב "ישן" וניתן לשלוח שוב.
// מקבל תאריך ייחוס אופציונלי (ברירת מחדל: עכשיו) כדי לאפשר בדיקה דטרמיניסטית.
export function getDedupCutoff(referenceDate = new Date()) {
  const cutoff = new Date(referenceDate);
  cutoff.setMonth(cutoff.getMonth() - DEDUP_WINDOW_MONTHS);
  return cutoff;
}

/**
 * [payload] is needed only for link_target: the decision comes from linkBelongsToSefaria alone.
 * A link of Sefaria goes to Sefaria, and Otzaria always gets a copy (it keeps the link corrections).
 */
export function getEmailRecipients(sourceFolder, reportKind, payload = null) {
  if (reportKind === 'link_target' && linkBelongsToSefaria(payload)) {
    return {
      primary: SEFARIA_ERRORS_RECIPIENT,
      cc: REPORTING_ERRORS_RECIPIENT,
      isSefariaOnly: false,
      isSefariaLink: true
    };
  }
  // Every other link belongs to Otzaria even when the underlying text has another source.
  if (reportKind === 'link_target' || !sourceFolder) {
    return {
      primary: REPORTING_ERRORS_RECIPIENT,
      cc: null,
      isSefariaOnly: false
    };
  }

  const normalizedSource = sourceFolder.toLowerCase();

  // בדיקה אם זה ספריא - שליחה לספריא עם עותק לתא שמע
  if (normalizedSource.includes('sefaria')) {
    return {
      primary: SEFARIA_ERRORS_RECIPIENT,
      cc: SOURCE_EMAIL_MAPPING.Tashma || null,
      isSefariaOnly: true
    };
  }

  // בדיקה של מקורות אחרים - שליחה גם לאוצריא וגם למקור
  for (const [sourceKey, sourceEmail] of Object.entries(SOURCE_EMAIL_MAPPING)) {
    if (sourceKey !== 'sefaria' && sourceKey !== 'sefariaToOtzaria' &&
        normalizedSource.includes(sourceKey.toLowerCase())) {
      return {
        primary: REPORTING_ERRORS_RECIPIENT,
        cc: sourceEmail,
        isSefariaOnly: false
      };
    }
  }

  // ברירת מחדל - רק לאוצריא
  return {
    primary: REPORTING_ERRORS_RECIPIENT,
    cc: null,
    isSefariaOnly: false
  };
}

// תוויות שבנתיב תוכן העניינים של אוצריא ("סימן שיח") — ספריא לא מזהה אותן ונופלת לתחילת הספר.
const REF_LABEL_RE = /^(?:סעיף קטן|סימן|סעיף|פרק|פסוק|הלכה|דף|עמוד)\s+/;

export function buildSefariaLink(bookTitle, currentRef, heRef) {
  // heRef הוא מראה המקום של ספריא עצמה (seforim.db), ומוביל לסגמנט המדויק.
  const exactRef = String(heRef ?? '').replace(/\s+/g, ' ').trim();
  if (exactRef) return `https://www.sefaria.org/${encodeURIComponent(exactRef)}`;
  if (!bookTitle || !currentRef) return '';

  let cleanRef = currentRef;
  if (cleanRef.startsWith(bookTitle)) {
    cleanRef = cleanRef.substring(bookTitle.length).replace(/^[,\s]+/, '');
  }
  cleanRef = cleanRef
    .split(',')
    .map((part) => part.trim().replace(REF_LABEL_RE, ''))
    .filter(Boolean)
    .join(', ');
  return `https://www.sefaria.org/${encodeURIComponent(`${bookTitle}, ${cleanRef}`)}`;
}

const WORDS_AROUND_CHANGE = 4;
const CORRECTION_BLOCK_MARKER = '--- הצעת תיקון ---';

const HTML_ENTITIES = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', thinsp: ' ', ensp: ' ', emsp: ' ' };

// סריקה קדימה בלבד: '>' בתוך מאפיין מצוטט אינו סוגר תגית, והערות אינן טקסט.
// סיומת תגית פגומה נשמרת פעם אחת, בלי סריקה חוזרת בכל '<' בתוכה.
function stripDisplayTags(text) {
  const parts = [];
  let keptFrom = 0;
  let searchFrom = 0;
  while (searchFrom < text.length) {
    const start = text.indexOf('<', searchFrom);
    if (start === -1) break;
    if (text.startsWith('<!--', start)) {
      const close = text.indexOf('-->', start + 4);
      parts.push(text.slice(keptFrom, start));
      keptFrom = close === -1 ? text.length : close + 3;
      searchFrom = keptFrom;
      continue;
    }
    const nameStart = start + (text[start + 1] === '/' ? 2 : 1);
    if (!/[a-z]/i.test(text[nameStart] ?? '')) {
      searchFrom = start + 1;
      continue;
    }
    let end = nameStart + 1;
    let quote = null;
    for (; end < text.length; end += 1) {
      const character = text[end];
      if (quote) {
        if (character === quote) quote = null;
      } else if (character === '"' || character === "'") quote = character;
      else if (character === '>') break;
    }
    if (end === text.length) break;
    parts.push(text.slice(keptFrom, start));
    keptFrom = end + 1;
    searchFrom = keptFrom;
  }
  parts.push(text.slice(keptFrom));
  return parts.join('');
}

// הטקסט כפי שהוא מוצג באתר המקור, כדי שהקטע יימצא בחיפוש שם. <br> מפריד בין מילים.
function toDisplayWords(line) {
  return stripDisplayTags(String(line ?? '').replace(/<br\s*\/?>/gi, ' '))
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name) => {
      if (name[0] !== '#') return HTML_ENTITIES[name.toLowerCase()] ?? entity;
      const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    })
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * כמה מילים סביב השינוי, כפי שהן בספר ואחרי התיקון (השינוי מסומן בכוכביות),
 * כדי שהמקבל יאתר את המקום בחיפוש באתר שלו. null כשאין שינוי בטקסט הנראה.
 */
export function buildCorrectionSnippets(correction) {
  return analyzeCorrection(correction)?.snippets ?? null;
}

function analyzeCorrection(correction) {
  const newLine = computeNewLine(correction);
  if (newLine === null) return null;
  const oldWords = toDisplayWords(correction.originalLine);
  const newWords = toDisplayWords(newLine);
  let prefix = 0;
  while (prefix < oldWords.length && prefix < newWords.length && oldWords[prefix] === newWords[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < oldWords.length - prefix &&
    suffix < newWords.length - prefix &&
    oldWords[oldWords.length - 1 - suffix] === newWords[newWords.length - 1 - suffix]
  ) suffix++;
  if (prefix === oldWords.length && prefix === newWords.length) return null;

  const from = Math.max(0, prefix - WORDS_AROUND_CHANGE);
  const until = Math.min(oldWords.length, oldWords.length - suffix + WORDS_AROUND_CHANGE);
  const changed = newWords.slice(prefix, newWords.length - suffix);
  const deleted = oldWords.slice(prefix, oldWords.length - suffix);
  const wrong = oldWords.slice(from, until).join(' ');
  const original = oldWords.join(' ');
  const needle = ` ${wrong} `;
  const searchable = ` ${original} `;
  const first = searchable.indexOf(needle);
  const ambiguous = first >= 0 && searchable.indexOf(needle, first + 1) >= 0;
  const snippets = {
    wrong,
    fixed: [
      ...newWords.slice(from, prefix),
      changed.length ? `*${changed.join(' ')}*` : `*(נמחק: ${deleted.join(' ')})*`,
      ...newWords.slice(newWords.length - suffix, Math.min(newWords.length, newWords.length - suffix + WORDS_AROUND_CHANGE)),
    ].join(' '),
    // שורה יכולה להכיל את אותו קטע כמה פעמים. המיקום והנוסחים המלאים מגיעים
    // גם למטפל בדוא״ל; השדות המדויקים וההיסטים בחוזה נשארים ללא שינוי.
    ...(ambiguous ? { context: {
      wordStart: from + 1, wordEnd: until, wordCount: oldWords.length,
      original, corrected: newWords.join(' '),
    } } : {}),
  };
  return { snippets, currentText: currentTextExcerpt(oldWords, from, until, ambiguous) };
}

const MAX_CURRENT_WORDS = 160;

// שורה ארוכה במיוחד מצוטטת כחלון סביב השינוי; בקטע שחוזר בשורה — כולה, כי מיקום המילים מתייחס אליה.
function currentTextExcerpt(words, from, until, keepWhole) {
  if (keepWhole || words.length <= MAX_CURRENT_WORDS) return words.join(' ');
  // החלון ממורכז סביב השינוי, וליד קצה השורה מה שנשאר עובר לצד השני.
  const span = Math.max(MAX_CURRENT_WORDS, until - from);
  const start = Math.max(0, Math.min(from - Math.floor((span - (until - from)) / 2), words.length - span));
  const end = start + span;
  return `${start > 0 ? '… ' : ''}${words.slice(start, end).join(' ')}${end < words.length ? ' …' : ''}`;
}

/** הערת המדווח בלי בלוק ההצעה שהתוכנה מצרפת ל-error_details (מוצג כבר כטקסט שגוי/מתוקן). */
function reporterNote(errorDetails) {
  const details = String(errorDetails ?? '');
  const index = details.lastIndexOf(CORRECTION_BLOCK_MARKER);
  return (index >= 0 ? details.slice(0, index) : details).trim();
}

const htmlBox = (escapedValue) =>
  `<div style="background: #faf7f2; border: 1px solid #eee2d2; border-radius: 10px; padding: 14px; white-space: pre-wrap;">${escapedValue}</div>`;

function correctionSectionsHtml(snippets, note) {
  return `
          <h2 style="font-size: 18px; margin-bottom: 8px;">הטקסט השגוי</h2>
          ${htmlBox(escapeHtml(snippets.wrong))}
          <h2 style="font-size: 18px; margin: 20px 0 8px;">הטקסט המתוקן</h2>
          ${htmlBox(escapeHtml(snippets.fixed))}
          ${snippets.context ? `
          <p>${escapeHtml(correctionContextLabel(snippets.context))}</p>
          <h2 style="font-size: 18px; margin: 20px 0 8px;">השורה המקורית המלאה</h2>
          ${htmlBox(escapeHtml(snippets.context.original))}
          <h2 style="font-size: 18px; margin: 20px 0 8px;">השורה המתוקנת המלאה</h2>
          ${htmlBox(escapeHtml(snippets.context.corrected))}` : ''}
          ${note ? `<h2 style="font-size: 18px; margin: 20px 0 8px;">הערת המדווח</h2>
          ${htmlBox(escapeHtml(note))}` : ''}`;
}

function correctionContextLabel(context) {
  return `הקטע מופיע יותר מפעם אחת בשורה. מיקום הקטע: מילים ${context.wordStart}–${context.wordEnd} מתוך ${context.wordCount}.`;
}

function emailView(payload) {
  if (payload.report_kind === 'link_target') {
    return linkBelongsToSefaria(payload) ? { sefariaLinkReport: sefariaLinkView(payload) } : { linkTarget: linkTargetView(payload) };
  }
  const isSefariaSource = getEmailRecipients(payload.source_folder, payload.report_kind).isSefariaOnly;
  // הצעת תיקון נשלחת במייל רק למקור החיצוני (לאוצריא היא נכנסת למערכת התיקונים),
  // וכל מקור צריך לאתר את המקום בחיפוש בטקסט שלו.
  const analysis = analyzeCorrection(payload.correction);
  return {
    isSefariaSource,
    sefariaLink: isSefariaSource ? buildSefariaLink(payload.book_title, payload.current_ref, payload.he_ref) : '',
    snippets: analysis?.snippets ?? null,
    currentText: analysis?.currentText ?? null,
  };
}

/** מראה מקום בשורה אחת להעתקה: של ספריא עצמה, ובלעדיו הספר והמיקום באוצריא. */
function sefariaSourceLine(payload) {
  const heRef = String(payload.he_ref ?? '').replace(/\s+/g, ' ').trim();
  if (heRef) return heRef;
  const title = String(payload.book_title ?? '').replace(/\s+/g, ' ').trim();
  const ref = String(payload.current_ref ?? '').replace(/\s+/g, ' ').trim();
  return !title || ref.startsWith(title) ? ref : `${title}, ${ref}`;
}

// ספריא מעתיקים מהמייל לחיפוש ולמערכת שלהם: טקסט רציף בלי מסגרות.
const toCcList = (ccRecipients) => (Array.isArray(ccRecipients) ? ccRecipients : [ccRecipients]).filter(Boolean);

function sefariaSections(payload, ccRecipients, { sefariaLink, snippets, currentText }) {
  const sections = [{ label: 'מקור', value: sefariaSourceLine(payload), inline: true }];
  if (sefariaLink) sections.push({ label: 'קישור', value: sefariaLink, inline: true, link: true });
  if (snippets) {
    const note = reporterNote(payload.error_details);
    sections.push(
      { label: 'הנוסח הנוכחי', value: currentText },
      { label: 'הטקסט השגוי', value: snippets.wrong },
      { label: 'הטקסט המתוקן', value: snippets.fixed },
    );
    if (snippets.context) {
      sections.push(
        { value: correctionContextLabel(snippets.context) },
        { label: 'הנוסח המתוקן המלא', value: snippets.context.corrected },
      );
    }
    if (note) sections.push({ label: 'הערת המדווח', value: note });
  } else {
    sections.push(
      { label: 'הנוסח הנוכחי', value: payload.context_text },
      { label: 'הטקסט המסומן', value: payload.selected_text },
      { label: 'פירוט הטעות', value: payload.error_details },
    );
  }
  return { sections, footer: sefariaFooter(payload, toCcList(ccRecipients)) };
}

function sefariaFooter(payload, ccList) {
  const footer = [
    'דווח דרך אוצריא',
    `שולח: ${payload.sender_email}`,
    `גרסת ספרייה: ${extractLibraryVersion(payload)}`,
    `מזהה דיווח: ${payload.report_id}`,
  ];
  if (ccList.length > 0) footer.push(`עותק נשלח גם ל: ${ccList.join(', ')}`);
  return footer;
}

/**
 * A link of Sefaria, for Sefaria: Sefaria's own refs and links to sefaria.org, the problem and the
 * reporter's words. No internal ids, line numbers or offsets; the full evidence stays in the report.
 */
function sefariaLinkView(payload) {
  const c = payload.link_context;
  const problem = linkProblemOf(payload);
  const oneLine = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
  const sourceRef = oneLine(c.sourceReference || payload.current_ref);
  const sourceTitle = oneLine(c.sourceBook.title);
  const targetRef = oneLine(c.targetLines.heRef) || oneLine(c.targetBook.title);
  const targetEnd = oneLine(c.targetLines.heRefEnd);
  const sections = [
    { label: 'סוג הבעיה', value: LINK_PROBLEM_LABELS[problem], inline: true },
    { label: 'מקור הקישור', value: !sourceRef || sourceRef.startsWith(sourceTitle) ? sourceRef || sourceTitle : `${sourceTitle}, ${sourceRef}`, inline: true },
  ];
  const sourceLink = buildSefariaLink(c.sourceBook.title, sourceRef, null);
  if (sourceLink) sections.push({ label: 'קישור למקור', value: sourceLink, inline: true, link: true });
  sections.push({ label: 'יעד הקישור', value: targetEnd ? `${targetRef} — ${targetEnd}` : targetRef, inline: true });
  const targetLink = buildSefariaLink(c.targetBook.title, '', c.targetLines.heRef);
  if (targetLink) sections.push({ label: 'קישור ליעד', value: targetLink, inline: true, link: true });
  sections.push({ label: 'סוג הקישור', value: String(c.connectionType).toLowerCase().replace(/_/g, ' '), inline: true });
  if (payload.proposed_target?.trim()) sections.push({ label: 'היעד המוצע', value: payload.proposed_target });
  if (String(payload.error_details ?? '').trim()) sections.push({ label: 'הסבר המדווח', value: payload.error_details });
  return { sections };
}

function renderSefariaText(payload, ccRecipients, view) {
  const { sections, footer } = sefariaSections(payload, ccRecipients, view);
  return renderSefariaBlocksText(sections, footer);
}

function renderSefariaBlocksText(sections, footer) {
  const blocks = sections.map(({ label, value, inline }) =>
    !label ? value : inline ? `${label}: ${value}` : `${label}:\n${value}`);
  return [...blocks, ['--', ...footer].join('\n')].join('\n\n');
}

function renderSefariaHtml(payload, ccRecipients, view) {
  const { sections, footer } = sefariaSections(payload, ccRecipients, view);
  return renderSefariaBlocksHtml(sections, footer);
}

function renderSefariaBlocksHtml(sections, footer) {
  const paragraph = ({ label, value, inline, link }) => {
    const escapedValue = escapeHtml(value);
    const shown = link
      ? `<a href="${escapedValue}">${escapedValue}</a>`
      : escapedValue.replace(/\r?\n/g, '<br>');
    if (!label) return `<p>${shown}</p>`;
    return inline
      ? `<p><strong>${label}:</strong> ${shown}</p>`
      : `<p><strong>${label}:</strong><br>${shown}</p>`;
  };
  return `<div dir="rtl" style="font-family: Arial, sans-serif; line-height: 1.6;">${
    sections.map(paragraph).join('')
  }<p style="color: #666;">--<br>${footer.map(escapeHtml).join('<br>')}</p></div>`;
}

/** Prepare correction snippets once for both formats; never cache across reports. */
export function buildEmailBodies(payload, ccRecipients = []) {
  const view = emailView(payload);
  return {
    html: renderHtml(payload, ccRecipients, view),
    text: renderText(payload, ccRecipients, view),
  };
}

export function buildHtml(payload, ccRecipients = []) {
  return renderHtml(payload, ccRecipients, emailView(payload));
}

function renderHtml(payload, ccRecipients, view) {
  if (view.linkTarget) return renderLinkTargetHtml(view.linkTarget);
  if (view.sefariaLinkReport) return renderSefariaBlocksHtml(view.sefariaLinkReport.sections, sefariaFooter(payload, toCcList(ccRecipients)));
  if (view.isSefariaSource) return renderSefariaHtml(payload, ccRecipients, view);
  const { snippets } = view;
  const escaped = Object.fromEntries(
    Object.entries(payload).map(([key, value]) => [key, escapeHtml(value)])
  );
  const libraryVersion = escapeHtml(extractLibraryVersion(payload));

  // הודעת העותק משקפת את נמעני ה-cc שבאמת קיבלו (לאחר סינון כפילויות), לא את המיפוי
  const ccList = (Array.isArray(ccRecipients) ? ccRecipients : [ccRecipients]).filter(Boolean);
  const ccNotification = ccList.length > 0 ?
    `<div style="background: #e8f4fd; border: 2px solid #2196f3; margin: 16px; padding: 16px; border-radius: 8px; text-align: center;">
      <strong style="color: #1976d2; font-size: 16px;">📧 עותק מדיווח זה נשלח גם ל: ${escapeHtml(ccList.join(', '))}</strong>
    </div>` : '';

  return `
    <div dir="rtl" style="font-family: Arial, sans-serif; background: #f7f4ef; padding: 24px; color: #222;">
      <div style="max-width: 760px; margin: 0 auto; background: #fff; border-radius: 14px; overflow: hidden; border: 1px solid #eadfce;">
        <div style="background: #d4a373; color: #fff; padding: 18px 24px;">
          <h1 style="margin: 0; font-size: 24px;">דיווח טעות חדש מאוצריא</h1>
        </div>
        ${ccNotification}
        <div style="padding: 24px; line-height: 1.7;">
          <p><strong>ספר:</strong> ${escaped.book_title}</p>
          <p><strong>מיקום:</strong> ${escaped.current_ref}</p>
          <p><strong>שורה:</strong> ${escaped.line_number}</p>
          <p><strong>גרסת ספרייה:</strong> ${libraryVersion}</p>
          <p><strong>נתיב:</strong> ${escaped.file_path}</p>
          <p><strong>תיקיית מקור:</strong> ${escaped.source_folder}</p>
          <hr style="border: none; border-top: 1px solid #eee; margin: 24px 0;">
          ${snippets ? correctionSectionsHtml(snippets, reporterNote(payload.error_details)) : `
          <h2 style="font-size: 18px; margin-bottom: 8px;">הטקסט המסומן</h2>
          ${htmlBox(escaped.selected_text)}
          <h2 style="font-size: 18px; margin: 20px 0 8px;">פירוט הטעות</h2>
          ${htmlBox(escaped.error_details)}
          <h2 style="font-size: 18px; margin: 20px 0 8px;">הקשר</h2>
          ${htmlBox(escaped.context_text)}`}
          <hr style="border: none; border-top: 1px solid #eee; margin: 24px 0;">
          <p><strong>שולח:</strong> ${escaped.sender_email}</p>
          <p><strong>נוצר בתאריך:</strong> ${escaped.created_at}</p>
          <p><strong>מזהה דיווח:</strong> ${escaped.report_id}</p>
        </div>
      </div>
    </div>
  `;
}

export function buildText(payload, ccRecipients = []) {
  return renderText(payload, ccRecipients, emailView(payload));
}

function renderText(payload, ccRecipients, view) {
  if (view.linkTarget) return renderLinkTargetText(view.linkTarget);
  if (view.sefariaLinkReport) return renderSefariaBlocksText(view.sefariaLinkReport.sections, sefariaFooter(payload, toCcList(ccRecipients)));
  if (view.isSefariaSource) return renderSefariaText(payload, ccRecipients, view);
  const { snippets } = view;
  const lines = [
    `ספר: ${payload.book_title}`,
    `מיקום: ${payload.current_ref}`,
  ];

  // הודעת העותק משקפת את נמעני ה-cc שבאמת קיבלו (לאחר סינון כפילויות)
  const ccList = (Array.isArray(ccRecipients) ? ccRecipients : [ccRecipients]).filter(Boolean);
  if (ccList.length > 0) {
    lines.push(`** עותק מדיווח זה נשלח גם ל: ${ccList.join(', ')} **`);
  }

  lines.push(
    `שורה: ${payload.line_number}`,
    `גרסת ספרייה: ${extractLibraryVersion(payload)}`,
    `נתיב: ${payload.file_path}`,
    `תיקיית מקור: ${payload.source_folder}`,
    '',
  );
  if (snippets) {
    const note = reporterNote(payload.error_details);
    lines.push('הטקסט השגוי:', snippets.wrong, '', 'הטקסט המתוקן:', snippets.fixed, '');
    if (snippets.context) {
      lines.push(correctionContextLabel(snippets.context), '',
        'השורה המקורית המלאה:', snippets.context.original, '',
        'השורה המתוקנת המלאה:', snippets.context.corrected, '');
    }
    if (note) lines.push('הערת המדווח:', note, '');
  } else {
    lines.push('הטקסט המסומן:', payload.selected_text, '', 'פירוט הטעות:', payload.error_details, '', 'הקשר:', payload.context_text, '');
  }
  lines.push(
    `שולח: ${payload.sender_email}`,
    `נוצר בתאריך: ${payload.created_at}`,
    `מזהה דיווח: ${payload.report_id}`,
  );

  return lines.join('\n');
}

/** Full typed evidence is separate from the capped legacy display fields. */
function linkTargetView(payload) {
  const c = payload.link_context;
  const problem = linkProblemOf(payload);
  const proposed = problem === 'target' ? payload.proposed_target : (payload.proposed_target?.trim() ? payload.proposed_target : 'לא צוין');
  if (problem === 'missing_link') return missingLinkView(payload, c, proposed);
  const sections = [
    ['מזהה דיווח', payload.report_id],
    ['ספר המקור', c.sourceBook.title],
    ['מיקום המקור', c.sourceReference || payload.current_ref],
    ['שורות המקור (החל מ־1)', `${c.sourceLines.first}–${c.sourceLines.last}`],
    ['יעד הקישור הנוכחי', c.targetBook.title],
    ['מראה מקום נוכחי', c.targetLines.heRef || 'לא זמין'],
    ['סוף טווח היעד הנוכחי', c.targetLines.heRefEnd || 'לא זמין'],
    ['שורות היעד (החל מ־1)', `${c.targetLines.first}–${c.targetLines.last}`],
    ['היעד המוצע', proposed],
    ['הסבר המדווח', payload.error_details],
    ['מקור הטקסט', payload.source_folder],
    ['גרסת ספרייה', extractLibraryVersion(payload)],
    ['שולח', payload.sender_email],
  ];
  const instruction = 'הדיווח מיועד לבדיקת צוות אוצריא. יש לאמת את המופע ואת היעד ולשמור החלטה מאושרת במאגר תיקוני הקישורים של SeforimLibrary.';
  const evidence = JSON.stringify(c, null, 2);
  if (problem !== 'target') sections.splice(1, 0, ['סוג הבעיה', LINK_PROBLEM_LABELS[problem]]);
  const title = problem === 'target' ? 'דיווח על יעד קישור' : `דיווח על קישור: ${LINK_PROBLEM_LABELS[problem]}`;
  return { title, instruction, sections, evidence };
}

// No link exists yet, so there are no target rows: the source and the text the user marked.
function missingLinkView(payload, c, proposed) {
  const sections = [
    ['מזהה דיווח', payload.report_id],
    ['סוג הבעיה', LINK_PROBLEM_LABELS.missing_link],
    ['ספר המקור', c.sourceBook.title],
    ['מיקום המקור', c.sourceReference || payload.current_ref],
    ['שורות המקור (החל מ־1)', `${c.sourceLines.first}–${c.sourceLines.last}`],
    ['הטקסט המסומן', c.selectedText],
    ['היעד המוצע', proposed],
    ['הסבר המדווח', payload.error_details],
    ['מקור הטקסט', payload.source_folder],
    ['גרסת ספרייה', extractLibraryVersion(payload)],
    ['שולח', payload.sender_email],
  ];
  const instruction = 'הדיווח מיועד לבדיקת צוות אוצריא: המדווח סימן מקום שחסר בו קישור. יש לאמת את המקום ואת היעד לפני הוספת קישור.';
  return { title: `דיווח על קישור: ${LINK_PROBLEM_LABELS.missing_link}`, instruction, sections, evidence: JSON.stringify(c, null, 2) };
}

function renderLinkTargetText({ title, instruction, sections, evidence }) {
  return [title, instruction, ...sections.map(([label, value]) => `${label}:\n${value}`), `נתוני הקישור המלאים:\n${evidence}`].join('\n\n');
}

function renderLinkTargetHtml({ title, instruction, sections, evidence }) {
  return `<div dir="rtl" style="font-family: Arial, sans-serif; line-height: 1.6;"><h1>${title}</h1><p>${instruction}</p>${
    sections.map(([label, value]) => `<p><strong>${label}:</strong><br>${escapeHtml(value).replace(/\r?\n/g, '<br>')}</p>`).join('')
  }<h2>נתוני הקישור המלאים</h2><pre dir="ltr" style="white-space: pre-wrap; overflow-wrap: anywhere;">${escapeHtml(evidence)}</pre></div>`;
}
