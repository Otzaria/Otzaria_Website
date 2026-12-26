/**
 * מתג החיבור של שירות הקליטה לאתר. כבוי כברירת מחדל: כל ה-routes של הקליטה מחזירים 404 לפני קריאת גוף, סשן, סוד או מסד נתונים.
 * OTZ_INGEST_ROUTE_ENABLED=true  : מפעיל את קבלת ה-webhook, את מפעיל הקרון ואת מסך הניטור.
 * זה מתג נפרד מ-OTZ_INGEST_ENABLED (כתיבה ל-GitHub) ומ-OTZ_INGEST_DRY_RUN: אפשר לקבל webhooks ולתכנן בלי לכתוב דבר.
 */
const on = (v) => v === '1' || String(v ?? '').trim().toLowerCase() === 'true'

export const isIngestRouteEnabled = (env = process.env) => on(env.OTZ_INGEST_ROUTE_ENABLED)
