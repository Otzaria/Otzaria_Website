// Only the read surface may use this fallback. All action, transfer and automation
// handlers retain getDevhubGithubConfig and their separate dedicated tokens.
import { getBotReadToken } from '../github/botToken.js'
import { getDevhubGithubConfig, productionDefault } from './flags.js'

export function getDevhubReadConfig(env = process.env, { getReader = getBotReadToken } = {}) {
  const config = getDevhubGithubConfig(env)
  if (config.token) return { ...config, source: 'dedicated', publicOnly: false }
  if (productionDefault(env.GITHUB_DEVHUB_USE_BOT_READ, env)) {
    const token = getReader(env)
    if (token) return { ...config, token, source: 'bot-read', publicOnly: true }
  }
  return { ...config, source: 'unconfigured', publicOnly: true }
}
