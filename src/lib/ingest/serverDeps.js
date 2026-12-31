/**
 * הרכבת שירות הקליטה בתוך תהליך האתר (חיבור ל-Mongo של האתר, סוד webhook, אימות App). נטען עצלנית, פעם אחת לתהליך.
 * - webhook בלבד: מספיק OTZ_INGEST_WEBHOOK_SECRET. בלי פרטי App אין קריאות/כתיבות ל-GitHub (processInbox בלי github מקבל רק אירועים שאינם דורשים שליפה).
 * - עם פרטי App: קריאה (REST + GraphQL כשאילתה בלבד). writer ו-getRegistry נבנים רק כשהכתיבה מותרת (OTZ_INGEST_ENABLED=true ו-OTZ_INGEST_DRY_RUN=false).
 */
import connectDB from '../db.js'
import mongoose from 'mongoose'
import { createMongoStore as createAutomationStore } from '../devhub/automation/store.js'
import { isAutomationFeatureEnabled } from '../devhub/automation/flags.js'
import { botWriteConfigured, hasLiveStatusCredentials } from '../devhub/actionCredentials.js'
import { getDevhubReadConfig } from '../devhub/readConfig.js'
import { isKilled } from '../devhub/automation/loopGuard.js'
import { actionsWriteToken, isActionEnabled } from '../devhubActions/flags.js'
import { loadProjectsConfig, projectForKind } from '../projects/projectConfig.js'
import { loadAppCredentials, loadIngestConfig, loadWebhookSecrets } from './config.js'
import { createInstallationAuth, createTokenGraphqlQuery, createTokenGraphqlWriter, createTokenTransport } from './appAuth.js'
import { assertReadOnlyGraphql, assertReadOnlyTransport, createGithubReader } from './githubRead.js'
import { createGithubWriter } from './githubWriter.js'
import { createRegistryProvider } from './liveRegistry.js'
import { createIngestService } from './service.js'
import { createMongoStore } from './store.mongo.js'

/** בונה את השירות מסביבה ומסד נתונים נתונים. מופרד מהמטמון כדי שיהיה ניתן לבדיקה. */
export function composeIngestService({ env = process.env, db, fetch: f = globalThis.fetch, clock = Date.now, incomingIssue = null, issueProgress = null } = {}) {
  const projectsCfg = loadProjectsConfig(env)
  const cfg = loadIngestConfig(env, { org: projectsCfg.org })
  const secrets = loadWebhookSecrets(env)
  const store = createMongoStore(db)

  let github = null
  let writer = null
  let getRegistry = null
  if (env.OTZ_INGEST_APP_ID || env.OTZ_INGEST_INSTALLATION_ID || env.OTZ_INGEST_APP_PRIVATE_KEY) {
    const auth = createInstallationAuth({ ...loadAppCredentials(env), fetch: f, clock })
    const gql = assertReadOnlyGraphql(createTokenGraphqlQuery({ getToken: auth.getToken, fetch: f }))
    github = createGithubReader(assertReadOnlyTransport(createTokenTransport({ getToken: auth.getToken, fetch: f })), { gql, org: cfg.org })
    getRegistry = createRegistryProvider({ gql, projectsCfg, clock })
    if (cfg.writesAllowed) {
      writer = createGithubWriter({ graphql: createTokenGraphqlWriter({ getToken: auth.getToken, fetch: f }), cfg })
    }
  }
  if (!issueProgress && github && cfg.writesAllowed && isAutomationFeatureEnabled('STATUS', env) &&
      isActionEnabled('set-status', env) && getDevhubReadConfig(env).token &&
      (actionsWriteToken(env) || botWriteConfigured(env))) {
    const automationStore = createAutomationStore({ getCollection: async () => db.collection('devhub_automation') })
    issueProgress = async (repo, item) => {
      if ((await isKilled({ env, store: automationStore })).killed) return null
      if (!(await hasLiveStatusCredentials(env))) return null
      return github.getIssueProgress(repo, item, projectForKind(projectsCfg, 'issue').number)
    }
  }
  const service = createIngestService({ store, cfg, projectsCfg, secret: secrets, github, writer, getRegistry, clock, incomingIssue: cfg.writesAllowed && github ? incomingIssue : null, issueProgress })
  return { service, store, cfg, projectsCfg, hasGithub: Boolean(github), canWrite: Boolean(writer) }
}

let cached = null

export function getIngestRuntime() {
  if (!cached) {
    cached = (async () => {
      await connectDB()
      const db = mongoose.connection.db
      const { isAutomationFeatureEnabled } = await import('../devhub/automation/flags.js')
      let incomingIssue = null
      if (isAutomationFeatureEnabled('RULES')) {
        const { createIncomingIssueProcessor } = await import('../devhub/automation/incomingServer.js')
        incomingIssue = createIncomingIssueProcessor({ db, env: process.env, fetch: globalThis.fetch })
      }
      const runtime = composeIngestService({ db, incomingIssue })
      await runtime.store.ensureIndexes()
      return runtime
    })().catch((e) => { cached = null; throw e })
  }
  return cached
}

export const resetIngestRuntimeForTests = () => { cached = null }
