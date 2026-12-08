import { after } from 'next/server';
import { handleUpdateInbound } from '@/lib/update-notifications/handlers';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  return handleUpdateInbound(request, { schedule: after });
}
