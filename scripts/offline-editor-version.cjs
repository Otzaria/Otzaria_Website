// מספר הגרסה ותאריך היציאה של העורך האופליין (public/export-editor/dicta-editor-offline.html).
//
// הקובץ נבנה מחדש בכל פריסה, ולכן הגרסה נגזרת מהתוכן ולא מ-git: הבנייה בשרת מושכת
// בעומק 1 בלבד (scripts/deploy-web.sh), כך שאין שם היסטוריה לספור ממנה קומיטים.
// מצב הגרסה (מספר, טביעת תוכן, תאריך) נשמר בקובץ קבוע מחוץ לתיקיות הגרסאות של הפריסה
// (OFFLINE_EDITOR_VERSION_STATE). כשטביעת התוכן משתנה, המספר עולה באחד והתאריך מתעדכן;
// כשהיא זהה, הגרסה נשארת כפי שהייתה, גם אחרי כמה פריסות.
//
// טביעת התוכן מחושבת מהקוד המוטמע בלבד (React + רכיבי העורך), לא מה-CSS: ה-CSS הוא
// באנדל Tailwind של האתר כולו ומשתנה כמעט בכל פריסה, גם כשהעורך עצמו לא השתנה.
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const MANIFEST_FILE_NAME = 'dicta-editor-offline.json';

function contentHash(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function isValidState(state) {
  return Boolean(state) &&
    Number.isInteger(state.version) && state.version > 0 &&
    typeof state.hash === 'string' &&
    typeof state.releasedAt === 'string';
}

// מחזיר את אותו אובייקט כשהתוכן לא השתנה (כדי שהקורא ידע שאין מה לכתוב).
function nextVersionState(previous, hash, now = new Date()) {
  if (isValidState(previous) && previous.hash === hash) return previous;
  const version = isValidState(previous) ? previous.version + 1 : 1;
  return { version, hash, releasedAt: now.toISOString() };
}

function downloadFileName(version) {
  return `dicta-editor-offline-v${version}.html`;
}

// מה שהאתר קורא (דף "כלי עריכה"): בלי טביעת התוכן, שאין בה צורך מחוץ לבנייה.
function buildManifest(state) {
  return {
    version: state.version,
    releasedAt: state.releasedAt,
    fileName: downloadFileName(state.version),
  };
}

async function readState(statePath) {
  let text;
  try {
    text = await fs.readFile(statePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch {
    // לא מאפסים לגרסה 1 בשקט: זה היה נראה למשתמשים כמו שנמוך לגרסה ישנה.
    throw new Error(`Offline editor version state is not valid JSON: ${statePath}`);
  }
}

async function writeState(statePath, state) {
  await fs.mkdir(path.dirname(statePath), { recursive: true });
  const tempPath = `${statePath}.tmp`;
  await fs.writeFile(tempPath, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  await fs.rename(tempPath, statePath);
}

async function resolveVersion(statePath, hash, now = new Date()) {
  const previous = await readState(statePath);
  const state = nextVersionState(previous, hash, now);
  if (state !== previous) await writeState(statePath, state);
  return state;
}

module.exports = {
  MANIFEST_FILE_NAME,
  contentHash,
  nextVersionState,
  downloadFileName,
  buildManifest,
  readState,
  writeState,
  resolveVersion,
};
