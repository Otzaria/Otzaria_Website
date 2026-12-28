import { NextResponse } from 'next/server';
import { authorizeCron } from '@/lib/corrections/runtime';
import { isIngestRouteEnabled } from '@/lib/ingest/flags';
import { runIngestTask, TASKS } from '@/lib/ingest/runner';
import { getIngestRuntime } from '@/lib/ingest/serverDeps';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// ההרצה התקופתית של שירות הקליטה, מקרון חיצוני עם CRON_SECRET: ?task=tick (כל דקה) | incremental (15 דק') | hourly | nightly.
// כבויה כברירת מחדל (404 לפני בדיקת הסוד). במצב dry-run אין כתיבה ל-GitHub: drain מחזיר no_writer.
async function run(request) {
  if (!isIngestRouteEnabled()) return new NextResponse(null, { status: 404 });
  const auth = authorizeCron(request);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const task = new URL(request.url).searchParams.get('task') || 'tick';
  if (!TASKS.includes(task)) return NextResponse.json({ error: 'unknown_task', tasks: TASKS }, { status: 400 });
  try {
    const { service } = await getIngestRuntime();
    const report = await runIngestTask(service, task);
    return NextResponse.json({ ok: true, task, report }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[ingest-sync] task failed:', task, err?.code || err?.name);
    return NextResponse.json({ ok: false, task, error: 'task_failed' }, { status: 500 });
  }
}

export async function POST(request) { return run(request); }
export async function GET(request) { return run(request); }
