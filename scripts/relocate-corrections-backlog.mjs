#!/usr/bin/env node
/**
 * איתור מחדש, במגבלות חישוב גדולות, של דיווחים פתוחים ופנויים שנשארו בתור הידני כ"המקור השתנה" / "המקור לא אותר" /
 * "כבר תוקן ולא אומת": מה שכבר תוקן בספרייה נסגר, מה שאותר ביחידות נשלח לשירות הבדיקה, והשאר נשאר בלי שינוי. בלי מיילים.
 * אותם כללים כמו באתר; רץ בתהליך נפרד כדי שהאתר לא יישא את החישוב. ברירת מחדל: dry-run.
 * הלוגיקה והבדיקות: src/lib/corrections/relocate-backlog.js (+ .int.test.mjs).
 *
 * הרצה (בתיקיית האתר), בתוך מגבלת זיכרון:
 *   systemd-run --wait --pipe -p MemoryMax=1200M -p MemorySwapMax=0 --working-directory=<האתר> \
 *     node --max-old-space-size=900 scripts/relocate-corrections-backlog.mjs [--log <file.jsonl> [--texts]]     # dry-run
 *   ... --apply --log <file.jsonl>
 *   ... --revert --run <runId> [--apply]
 * env (מ-.env): MONGODB_URI ומשתני התיקונים של האתר.
 */
import mongoose from 'mongoose';
import { runRelocateCli } from '../src/lib/corrections/relocate-backlog.js';

try { (await import('dotenv')).config({ quiet: true }); } catch { /* dotenv אופציונלי */ }
const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/otzaria_db';

const code = await runRelocateCli(process.argv.slice(2), {
  connect: () => mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000 }),
  disconnect: () => mongoose.disconnect(),
});
process.exit(code);
