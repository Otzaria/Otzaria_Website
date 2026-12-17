/**
 * תיקון מיקומי issues של דיווחי התוכנה (issue שהועבר לריפו אחר בלי שה-webhook קלט את ההעברה).
 * ברירת מחדל: dry-run — מדפיס מה הועבר ומה חסר, בלי לכתוב. --apply — מעדכן (לעולם אינו סוגר ואינו שולח מייל).
 *   node scripts/reconcile-app-report-issues.mjs [--apply] [--limit=50]
 */
import nextEnv from '@next/env';
import mongoose from 'mongoose';

nextEnv.loadEnvConfig(process.cwd(), false);
// אחרי טעינת ה-env: db.js קורא את MONGODB_URI בזמן הייבוא
const { default: connectDB } = await import('../src/lib/db.js');
const { getAppReportsConfig } = await import('../src/lib/app-reports/config.js');
const { reconcileIssueLocations, RECONCILE_BATCH } = await import('../src/lib/app-reports/transfer.js');

const apply = process.argv.includes('--apply');
const limitArg = process.argv.find((a) => a.startsWith('--limit='));
const limit = limitArg ? Number.parseInt(limitArg.slice('--limit='.length), 10) : RECONCILE_BATCH;

try {
  if (!Number.isInteger(limit) || limit < 1) throw new Error('--limit must be a positive integer');
  await connectDB();
  const result = await reconcileIssueLocations({ apply, limit, config: getAppReportsConfig() });
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
