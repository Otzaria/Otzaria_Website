/**
 * מתג החיבור של שירות הקליטה לאתר. פעיל כברירת מחדל בייצור עם הגדרות App וסודות מלאות; אחרת כבוי: כל ה-routes של הקליטה מחזירים 404 לפני קריאת גוף, סשן, סוד או מסד נתונים.
 * OTZ_INGEST_ROUTE_ENABLED=true  : מפעיל את קבלת ה-webhook, את מפעיל הקרון ואת מסך הניטור.
 * זה מתג נפרד מ-OTZ_INGEST_ENABLED (כתיבה ל-GitHub) ומ-OTZ_INGEST_DRY_RUN: אפשר לקבל webhooks ולתכנן בלי לכתוב דבר.
 */
import { flagOn, isUnset } from '../devhub/flags.js'
import { loadAppCredentials, loadWebhookSecrets } from './config.js'

export function isIngestRouteEnabled(env = process.env) {
  if (!isUnset(env.OTZ_INGEST_ROUTE_ENABLED)) return flagOn(env.OTZ_INGEST_ROUTE_ENABLED)
  if (env.NODE_ENV !== 'production' || !String(env.CRON_SECRET || '').trim()) return false
  try {
    loadAppCredentials(env)
    loadWebhookSecrets(env)
    return true
  } catch {
    return false
  }
}
