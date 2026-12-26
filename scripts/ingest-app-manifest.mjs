#!/usr/bin/env node
/**
 * מדפיס את מניפסט ה-GitHub App "Otzaria Project Sync" (קריאה בלבד מהקוד; לא יוצר דבר ולא פונה לרשת).
 *   node scripts/ingest-app-manifest.mjs --webhook-url=https://<site>/api/ingest/webhook --redirect-url=https://<site>/api/ingest/app-created [--stage=dry-run|live]
 * ה-owner מגיש את ה-JSON ל-GitHub (Settings → Developer settings → GitHub Apps → New, או manifest flow). ראו docs/project-sync/INSTALL.he.md.
 */
import { buildGithubAppManifest } from '../src/lib/ingest/permissions.js'

const args = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const [k, ...v] = a.slice(2).split('='); return [k, v.join('=')] }))
try {
  console.log(JSON.stringify(buildGithubAppManifest({ webhookUrl: args['webhook-url'], redirectUrl: args['redirect-url'], stage: args.stage || 'dry-run' }), null, 2))
} catch (e) {
  console.error(`ingest-app-manifest: ${e.message}`)
  process.exit(2)
}
