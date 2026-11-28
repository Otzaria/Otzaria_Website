#!/usr/bin/env node
/**
 * הערכה מחדש של דיווחי תיקונים שהועברו לידני כי ה-PR שלהם נסגר בלי מיזוג (מנהל הספרייה סוגר PR
 * אחרי שהחיל אותו בקומיט מקומי). אותו כלל כמו מעקב ה-PR ב-worker: התיקון ב-main (בשורה המעוגנת) →
 * נסגר כפורסם; אחרת ממתין לקליטה עד PR_ABSORPTION_GRACE_SECONDS מרגע זיהוי הסגירה, ואז לידני;
 * תווית דחייה על ה-PR → ידני מיד. אידמפוטנטית; ברירת מחדל: dry-run. GitHub: קריאה בלבד, כל קובץ פעם אחת.
 * מסרב לרוץ בשבת/יו"ט (מהשקיעה בערב שבת/חג עד צאת הכוכבים במוצאי שבת/חג בירושלים, וגם לפי Hebcal) — גם ב-dry-run ובביטול,
 * ובודק שוב לפני כל כתיבה. הלוגיקה: src/lib/corrections/closed-pr-migration-cli.js ו-migrate.js.
 *
 * הרצה (בתיקיית האתר):
 *   node scripts/migrate-corrections-closed-prs.mjs [--apply] [--out <file.jsonl>] [--locate-budget large [--max-cells N]]
 *                                                    [--path-map <file.json>] [--exclude <id>]...
 *   node scripts/migrate-corrections-closed-prs.mjs --revert [--run <runId>] [--apply]   # ביטול (עם --run: הרצה אחת בלבד)
 * --out: שורת JSON לכל דיווח (מזהה, PR, נתיב, שורה, תוצאה, פעולה) — בלי פרטים אישיים.
 * --locate-budget: מגבלות חישוב גדולות יותר לשלב האיתור, להרצה ידנית בלבד (ה-worker והאתר אינם משתמשים בהן).
 * קודי יציאה: 0 הצלחה; 1 שגיאות (הרצה חוזרת משלימה אותן); 2 ארגומנטים שגויים; 3 שבת/יו"ט.
 * env (מ-.env): MONGODB_URI, וטוקן ה-GitHub של האתר (GITHUB_APP_* או DICTA_LIBRARY_GITHUB_TOKEN).
 */
import mongoose from 'mongoose';
import { runClosedPrMigrationCli } from '../src/lib/corrections/closed-pr-migration-cli.js';

try { (await import('dotenv')).config({ quiet: true }); } catch { /* dotenv אופציונלי */ }
const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/otzaria_db';

const code = await runClosedPrMigrationCli(process.argv.slice(2), {
  connect: () => mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000 }),
  disconnect: () => mongoose.disconnect(),
});
process.exit(code);
