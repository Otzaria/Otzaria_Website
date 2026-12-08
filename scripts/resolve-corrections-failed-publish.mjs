#!/usr/bin/env node
/**
 * סקריפט חד-פעמי לדיווחים שמתנדב אישר והפרסום שלהם נכשל (חקירת 27.11.2026, investigation/failed-publish-20261127,
 * סוגים ב, ג, ד, ו, ו-6b0695804b9f41b9c7e782de): דחייה / סגירה לפי החלטת מנהל הספרייה ב-PR, סגירת "כבר תוקן במקור",
 * ופרסום מחדש של האישור המקורי במסלול הפרסום של האתר. המזהים מ-results/buckets.json הם מועמדים בלבד — כל דיווח
 * נבדק מחדש מול main בזמן הריצה (כולל SHA הקובץ מול הקומיט שעליו סווג). ברירת מחדל: dry-run. אינו שולח מייל.
 * מסרב לרוץ בשבת/יו"ט (גם ב-dry-run ובביטול) ובודק שוב לפני כל כתיבה.
 * הלוגיקה והבדיקות: src/lib/corrections/failed-publish-backlog.js (+ .int.test.mjs).
 *
 * הרצה (בתיקיית האתר):
 *   node scripts/resolve-corrections-failed-publish.mjs --candidates <buckets.json> --classified-at <sha> [--path-map <file.json>]
 *        [--class B|C|D|X|F]... [--exclude <id>]...                                    # dry-run
 *   ... --apply --log <file.jsonl>                                                    # כתיבה, שורה ביומן לכל דיווח
 *   node scripts/resolve-corrections-failed-publish.mjs --revert <file.jsonl> [--apply] # ביטול לפי היומן
 * קודי יציאה: 0 הצלחה; 1 שגיאות; 2 ארגומנטים שגויים; 3 שבת/יו"ט.
 * env (מ-.env): MONGODB_URI, וטוקן ה-GitHub של האתר (GITHUB_APP_* או DICTA_LIBRARY_GITHUB_TOKEN) — לקריאה בלבד.
 */
import mongoose from 'mongoose';
import { runFailedPublishCli } from '../src/lib/corrections/failed-publish-backlog.js';

try { (await import('dotenv')).config({ quiet: true }); } catch { /* dotenv אופציונלי */ }
const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/otzaria_db';

const code = await runFailedPublishCli(process.argv.slice(2), {
  connect: () => mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000 }),
  disconnect: () => mongoose.disconnect(),
});
process.exit(code);
