import { NextResponse } from 'next/server';
import { isIngestRouteEnabled } from '@/lib/ingest/flags';
import { getIngestRuntime } from '@/lib/ingest/serverDeps';

import { readBodyBytesLimited } from '@/lib/corrections/report-email';
import { loadIngestConfig, loadWebhookSecrets } from '@/lib/ingest/config';
import { verifySignature } from '@/lib/ingest/signature';

export const dynamic = 'force-dynamic';

// נקודת הקבלה של webhooks מה-GitHub App "Otzaria Project Sync". כבויה כברירת מחדל (404). האימות הוא חתימת HMAC על הגוף הגולמי,
// לא סשן, ולכן אין כאן NextAuth. חתימה לא תקינה נדחית 401 לפני כל גישה לאחסון (service.receiveWebhook).
export async function POST(request) {
  if (!isIngestRouteEnabled()) return new NextResponse(null, { status: 404 });
  try {
    const cfg = loadIngestConfig();
    const rawBody = Buffer.from(await readBodyBytesLimited(request, cfg.receiver.maxBodyBytes));
    const signature = verifySignature(loadWebhookSecrets(), rawBody, request.headers.get('x-hub-signature-256'));
    if (!signature.ok) return NextResponse.json({ error: signature.reason }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
    const { service } = await getIngestRuntime();
    const r = await service.receiveWebhook({ headers: request.headers, rawBody });
    return NextResponse.json(r.body, { status: r.status, headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    if (err?.code === 'BODY_TOO_LARGE') return NextResponse.json({ error: 'payload_too_large' }, { status: 413, headers: { 'Cache-Control': 'no-store' } });
    console.error('[ingest-webhook] failed:', err?.code || err?.name);
    return NextResponse.json({ error: 'ingest_unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
