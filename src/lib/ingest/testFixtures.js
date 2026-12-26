/** בוני נתונים לבדיקות (payloads בצורה של GitHub). לא מיובא מקוד ייצור. */
import { buildConfig } from '../projects/projectConfig.js'
import { loadIngestConfig } from './config.js'
import { computeSignature } from './signature.js'

export const SECRET = 'test-webhook-secret-0123456789'
export const NOW = Date.parse('2026-12-06T12:00:00Z')
export const iso = (offsetDays = 0) => new Date(NOW + offsetDays * 86400000).toISOString()

export const splitCfg = () => buildConfig({ projects: { issues: { number: 2 }, pullRequests: { number: 7 } } })
export const singleCfg = () => buildConfig({ projects: { issues: { number: 2 } } })
export const liveCfg = (extra = {}) => loadIngestConfig({ OTZ_INGEST_ENABLED: 'true', OTZ_INGEST_DRY_RUN: 'false', ...extra })
export const dryCfg = (extra = {}) => loadIngestConfig({ ...extra })

export const repo = (name, over = {}) => ({
  id: 1000 + [...name].reduce((a, c) => a + c.charCodeAt(0), 0),
  node_id: `R_kgDO${name.replace(/[^A-Za-z0-9]/g, '')}`,
  name, full_name: `Otzaria/${name}`, owner: { login: 'Otzaria' }, private: false, fork: false, archived: false, disabled: false, open_issues_count: 1, pushed_at: iso(-1), ...over,
})
export const user = (login = 'alice', type = 'User') => ({ login, type })

let seq = 0
export const issue = (r, number, over = {}) => ({
  node_id: `I_kwDO${r.name.replace(/[^A-Za-z0-9]/g, '')}${number}x${++seq}`, number, state: 'open', state_reason: null, user: user(), labels: [], body: '',
  html_url: `https://github.com/${r.full_name}/issues/${number}`, created_at: iso(-3), updated_at: iso(-1), closed_at: null, ...over,
})
export const pull = (r, number, over = {}) => ({
  node_id: `PR_kwDO${r.name.replace(/[^A-Za-z0-9]/g, '')}${number}x${++seq}`, number, state: 'open', draft: false, merged_at: null, user: user(), labels: [], body: '',
  html_url: `https://github.com/${r.full_name}/pull/${number}`, created_at: iso(-3), updated_at: iso(-1), closed_at: null,
  head: { ref: 'feature', repo: { node_id: 'R_kgDOforkrepo' } }, base: { ref: 'dev', repo: r }, ...over,
})

export const deliver = (event, payload, { id = `d-${++seq}-aaaaaaaa`, secret = SECRET, body } = {}) => {
  const raw = Buffer.from(body ?? JSON.stringify(payload))
  return { headers: { 'x-github-event': event, 'x-github-delivery': id, 'x-hub-signature-256': computeSignature(secret, raw) }, rawBody: raw, id }
}
export const issuesEvent = (r, action, i, extra = {}) => ({ action, issue: i, repository: r, sender: user('bob'), ...extra })
export const prEvent = (r, action, p, extra = {}) => ({ action, pull_request: p, repository: r, sender: user('bob'), ...extra })
