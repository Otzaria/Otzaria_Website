// מקורות קבועים בלבד. בקשת cron אינה יכולה לבחור URL, מאגר, טקסט או נמען.
const REPOSITORIES = { software: 'Otzaria/otzaria', library: 'Otzaria/SeforimLibrary' };
const API_LIMIT = 512 * 1024;
export const CONTENT_LIMIT = 256 * 1024;
const ASSET_HOSTS = new Set(['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com']);

async function readLimited(response, limit) {
  if (Number(response.headers.get('content-length')) > limit) throw new Error('Update source is too large');
  const reader = response.body?.getReader();
  if (!reader) return '';
  const parts = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error('Update source is too large');
      parts.push(value);
    }
  } finally {
    await reader.cancel();
  }
  return Buffer.concat(parts).toString('utf8');
}

async function fetchText(url, { fetchImpl = fetch, limit, headers = {}, asset = false } = {}) {
  let target = new URL(url);
  for (let redirects = 0; redirects <= 3; redirects += 1) {
    const response = await fetchImpl(target.href, {
      headers: { 'User-Agent': 'otzaria-update-notifications', ...headers },
      redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(15_000),
    });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (!asset || !location) throw new Error('Unexpected update source redirect');
      target = new URL(location, target);
      if (target.protocol !== 'https:' || target.port || target.username || target.password || !ASSET_HOSTS.has(target.hostname)) {
        throw new Error('Unexpected update asset host');
      }
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Update source answered ${response.status}`);
    }
    return readLimited(response, limit);
  }
  throw new Error('Too many update source redirects');
}

export function appChangelogSection(markdown, tag) {
  const parts = /^[\d.]+/.exec(tag)?.[0].split('.');
  const version = parts && [3, 4].includes(parts.length) && parts.every((part) => /^\d+$/.test(part)) ? parts.join('.') : null;
  if (!version) throw new Error('Unrecognized software release version');
  const lines = markdown.replaceAll('\r\n', '\n').split('\n');
  const start = lines.findIndex((line) => line.trimEnd() === `* **${version}**`);
  if (start < 0) throw new Error('Software release has no matching changelog section');
  let end = start + 1;
  while (end < lines.length && !lines[end].startsWith('* **')) end += 1;
  const body = lines.slice(start + 1, end).map((line) => line.replace(/^[ \t]+-\s/, '- ')).join('\n').trim();
  if (!body) throw new Error('Software changelog section is empty');
  return body;
}

export async function latestRelease(topic, { fetchImpl = fetch, env = process.env } = {}) {
  const repository = REPOSITORIES[topic];
  if (!repository) throw new Error('Unknown release source');
  const headers = { Accept: 'application/vnd.github+json' };
  if (env.UPDATE_NOTIFICATIONS_GITHUB_TOKEN) headers.Authorization = `Bearer ${env.UPDATE_NOTIFICATIONS_GITHUB_TOKEN}`;
  const raw = await fetchText(`https://api.github.com/repos/${repository}/releases/latest`, { fetchImpl, headers, limit: API_LIMIT });
  const release = JSON.parse(raw);
  if (release.draft || release.prerelease) return null;
  if (!Number.isSafeInteger(release.id) || release.id <= 0 || typeof release.tag_name !== 'string' ||
      !release.tag_name || release.tag_name.length > 120 || /[\x00-\x20\x7f]/.test(release.tag_name) ||
      !release.published_at || !Number.isFinite(Date.parse(release.published_at))) {
    throw new Error('Invalid published release');
  }
  return {
    topic, repository, version: release.tag_name,
    eventKey: `github:${repository}:${release.tag_name}`,
    sourceKey: topic, revision: release.tag_name,
    publishedAt: new Date(release.published_at),
    sourceUrl: `https://github.com/${repository}/releases/tag/${encodeURIComponent(release.tag_name)}`,
    hasLibraryChanges: Array.isArray(release.assets) && release.assets.some((asset) => asset.name === 'library-changes.md' && asset.state === 'uploaded'),
  };
}

export async function releaseContent(release, { fetchImpl = fetch } = {}) {
  if (release.topic === 'software') {
    const path = encodeURIComponent('יומן שינויים.md');
    const markdown = await fetchText(`https://raw.githubusercontent.com/Otzaria/otzaria/${encodeURIComponent(release.version)}/assets/${path}`, { fetchImpl, limit: CONTENT_LIMIT });
    return { title: 'גרסה חדשה של אוצריא', content: appChangelogSection(markdown, release.version) };
  }
  if (!release.hasLibraryChanges) throw new Error('Published library release has no library-changes.md asset');
  const content = await fetchText(`https://github.com/Otzaria/SeforimLibrary/releases/download/${encodeURIComponent(release.version)}/library-changes.md`, { fetchImpl, limit: CONTENT_LIMIT, asset: true });
  if (!content.trim()) throw new Error('Published library changelog is empty');
  return { title: 'עדכון ספריית אוצריא', content: content.trim() };
}

export function pluginPublication(plugin, { now, known = false, siteUrl }) {
  const id = String(plugin._id);
  const previous = (plugin.versions || []).at(-1);
  const lines = [plugin.shortDescription, '', `מפתח: ${plugin.author}`, `תאימות לאוצריא: ${plugin.compatibleWith}`];
  if (plugin.maxAppVersion) lines.push(`גרסת אוצריא מרבית: ${plugin.maxAppVersion}`);
  lines.push(`חיבור לאינטרנט: ${plugin.requiresNetwork ? (plugin.worksOffline ? 'נדרש (חלק מהתוסף עובד גם בלי רשת)' : 'נדרש') : 'אינו נדרש'}`);
  lines.push(`מצב: ${{ stable: 'יציב', beta: 'בטא', experimental: 'ניסיוני' }[plugin.status] || plugin.status}`);
  if (known && previous?.version) lines.push(`גרסה קודמת: ${previous.version}`);
  lines.push('', 'התיאור שפרסם המפתח:', plugin.description);
  if (known && (!previous || previous.description === plugin.description)) {
    lines.push('', 'לא פורסם תיאור שינויים נפרד לגרסה זו; הפרטים למעלה הם תיאור התוסף ודרישותיו הנוכחיות.');
  }
  return {
    topic: 'plugins', sourceKey: `plugin:${id}`, revision: plugin.version,
    eventKey: `plugin:${id}:${plugin.version}`,
    title: `${known ? 'גרסה חדשה לתוסף' : 'תוסף חדש'}: ${plugin.name}`,
    version: plugin.version, content: lines.join('\n'), publishedAt: now,
    sourceUrl: `${siteUrl}/plugins/${id}`,
  };
}
