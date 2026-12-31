import { randomUUID } from 'node:crypto';
import dbConnect from '@/lib/db';
import UpdateSource from '@/models/UpdateSource';
import UpdateMailJob from '@/models/UpdateMailJob';
import Plugin from '@/models/Plugin';
import { PUBLIC_PLUGIN_FILTER } from '@/lib/pluginStore';
import { enqueuePublication } from './worker';
import { latestRelease, releaseContent, pluginPublication } from './sources';

const LEASE_MS = 5 * 60_000;
const MAX_PLUGINS = 1000;

async function withSourceLease(topic, now, action) {
  const key = `scan:${topic}`;
  try {
    await UpdateSource.updateOne({ key }, { $setOnInsert: { key } }, { upsert: true });
  } catch (error) {
    if (error?.code !== 11000) throw error;
  }
  const leaseToken = randomUUID();
  const source = await UpdateSource.findOneAndUpdate(
    { key, $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now() } }] },
    { $set: { leaseToken, leaseUntil: new Date(now().getTime() + LEASE_MS) } },
    { returnDocument: 'after' },
  ).lean();
  if (!source) return { topic, status: 'busy' };
  const owned = { key, leaseToken };
  try {
    const result = await action(source, async () => {
      const renewed = await UpdateSource.updateOne(
        { ...owned, leaseUntil: { $gt: now() } },
        { $set: { leaseUntil: new Date(now().getTime() + LEASE_MS) } },
      );
      if (!renewed.matchedCount) throw new Error('Update scan lease was lost');
    });
    await UpdateSource.updateOne(owned, { $set: { initializedAt: source.initializedAt || now() } });
    return { topic, status: source.initializedAt ? 'checked' : 'initialized', ...result };
  } finally {
    await UpdateSource.updateOne(owned, { $set: { leaseUntil: null }, $unset: { leaseToken: '' } });
  }
}

async function record(publication, { seed, now, content }) {
  if (await UpdateMailJob.exists({ eventKey: publication.eventKey })) return { status: 'already_seen' };
  return enqueuePublication({ ...publication, ...(seed ? {} : await content()) }, { seed, now: now() });
}

/** מאתחל כל מקור בנפרד ללא דיוור היסטורי; כשל לא מקדם את אותו מקור. */
export async function pollUpdateSources({ now = () => new Date(), fetchImpl = fetch, env = process.env } = {}) {
  await dbConnect();
  const results = [];
  for (const topic of ['software', 'library', 'plugins']) {
    try {
      results.push(await withSourceLease(topic, now, async (state, renew) => {
        const seed = !state.initializedAt;
        if (topic !== 'plugins') {
          const release = await latestRelease(topic, { fetchImpl, env });
          if (!release) return { publications: [] };
          await renew();
          const result = await record(release, { seed, now, content: () => releaseContent(release, { fetchImpl }) });
          return { publications: [result] };
        }
        const plugins = await Plugin.find(PUBLIC_PLUGIN_FILTER)
          .select('_id name version shortDescription description author compatibleWith maxAppVersion requiresNetwork worksOffline status versions')
          .slice('versions', -1).sort({ _id: 1 }).limit(MAX_PLUGINS + 1).lean();
        if (plugins.length > MAX_PLUGINS) throw new Error('Plugin catalogue exceeds update scan limit');
        const siteUrl = new URL(env.NEXTAUTH_URL).origin;
        const publications = [];
        for (const plugin of plugins) {
          await renew();
          const sourceKey = `plugin:${plugin._id}`;
          const known = Boolean(await UpdateSource.exists({ key: sourceKey }));
          const publication = pluginPublication(plugin, { now: now(), known, siteUrl });
          publications.push(await record(publication, { seed, now, content: async () => ({}) }));
          await UpdateSource.updateOne({ key: sourceKey }, { $set: { revision: plugin.version } }, { upsert: true });
        }
        return { publications };
      }));
    } catch (error) {
      console.error(`[update-notifications] source=${topic}:`, error?.message);
      results.push({ topic, status: 'error', error: error?.message || 'Update source failed' });
    }
  }
  return results;
}
