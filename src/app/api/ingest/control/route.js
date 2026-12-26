import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { requireAccess } from '@/lib/apiResponse';
import { isAdmin } from '@/lib/roles';
import { isIngestRouteEnabled } from '@/lib/ingest/flags';
import { getIngestRuntime } from '@/lib/ingest/serverDeps';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'private, no-store' };

// ניטור ובקרה של שירות הקליטה, למנהל בלבד. כבוי כברירת מחדל (404 לפני סשן).
// GET: מצב (תור, תיבה מתה, כשלי סריקה, מונים, מפסק, התראות). POST {action:'kill'|'resume', reason?}: מתג הכיבוי באחסון (ללא פריסה).
export async function GET() {
  if (!isIngestRouteEnabled()) return new NextResponse(null, { status: 404 });
  const session = await getServerSession(authOptions);
  const denied = requireAccess(session, isAdmin);
  if (denied) return denied;
  try {
    const { service, hasGithub, canWrite } = await getIngestRuntime();
    return NextResponse.json({ ...(await service.health()), wiring: { hasGithub, canWrite } }, { headers: NO_STORE });
  } catch (err) {
    console.error('[ingest-control] health failed:', err?.code || err?.name);
    return NextResponse.json({ error: 'ingest_unavailable' }, { status: 503, headers: NO_STORE });
  }
}

export async function POST(request) {
  if (!isIngestRouteEnabled()) return new NextResponse(null, { status: 404 });
  const session = await getServerSession(authOptions);
  const denied = requireAccess(session, isAdmin);
  if (denied) return denied;
  let body = null;
  try { body = await request.json(); } catch { body = null; }
  if (!body || !['kill', 'resume'].includes(body.action)) return NextResponse.json({ error: 'bad_action' }, { status: 400, headers: NO_STORE });
  const reason = typeof body.reason === 'string' ? body.reason.slice(0, 200) : null;
  try {
    const { service } = await getIngestRuntime();
    await service.setKill(body.action === 'kill', reason);
    return NextResponse.json({ ok: true, killed: body.action === 'kill' }, { headers: NO_STORE });
  } catch (err) {
    console.error('[ingest-control] setKill failed:', err?.code || err?.name);
    return NextResponse.json({ error: 'ingest_unavailable' }, { status: 503, headers: NO_STORE });
  }
}
