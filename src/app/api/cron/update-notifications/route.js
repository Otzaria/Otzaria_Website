import { handleUpdateCron } from '@/lib/update-notifications/handlers';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;
export async function GET(request) {
  return handleUpdateCron(request);
}
export const POST = GET;
