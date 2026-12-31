// Server-side only. Resolve separate short-lived credentials before existing action handlers.
import { getBotDevhubWriteToken } from '../github/botToken.js'
import { getDevhubReadConfig } from './readConfig.js'
import { productionDefault } from './flags.js'

export function botWriteConfigured(env = process.env) {
  return productionDefault(env.GITHUB_DEVHUB_USE_BOT_WRITE, env) && Boolean(getBotDevhubWriteToken(env))
}

async function resolveToken(source, org) {
  try { return typeof source === 'function' ? await source(`${org}/devhub`) : source || null }
  catch { return null } // Never expose a credential or installation error to the client.
}

/** A per-request env copy; no mutation of process.env, no token sent to the client.
 * Explicit dedicated credentials take precedence. Existing dry-run flags and
 * all handler authorization/pilot/idempotency guards still apply. */
export async function resolveDevhubActionEnv(env = process.env, {
  allowBot = true, getRead = getDevhubReadConfig, getWriter = getBotDevhubWriteToken,
} = {}) {
  if (!allowBot) return env
  const config = getRead(env)
  const read = await resolveToken(config.token, config.org)
  const explicitWrite = String(env.GITHUB_DEVHUB_ACTIONS_TOKEN || '').trim()
  let write = explicitWrite || null
  if (!explicitWrite && read && productionDefault(env.GITHUB_DEVHUB_USE_BOT_WRITE, env)) {
    write = await resolveToken(getWriter(env), config.org)
  }
  if (!read || read === write) write = null
  return { ...env, GITHUB_DEVHUB_TOKEN: read || '', GITHUB_DEVHUB_ACTIONS_TOKEN: write || '' }
}
