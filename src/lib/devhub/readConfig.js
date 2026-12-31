// The shared read surface always uses either a dedicated read token or a scoped
// App token. Private repositories still require verified viewer permission.
import { getBotReadToken } from '../github/botToken.js'
import { getDevhubGithubConfig, productionDefault } from './flags.js'

export function getDevhubReadConfig(env = process.env, { getReader = getBotReadToken } = {}) {
  const config = getDevhubGithubConfig(env)
  if (config.token) return { ...config, source: 'dedicated', publicOnly: false }
  if (productionDefault(env.GITHUB_DEVHUB_USE_BOT_READ, env)) {
    const token = getReader(env)
    if (token) return { ...config, token, source: 'bot-read', publicOnly: false }
  }
  return { ...config, source: 'unconfigured', publicOnly: true }
}
