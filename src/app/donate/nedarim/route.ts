import { NEDARIM_WIDGET_SRC } from '@/lib/donationUrl'

// NodeBB stores its donation iframe URL outside this repository. Keep that
// URL stable across fund changes and never cache the external destination.
export function GET() {
  return new Response(null, {
    status: 307,
    headers: {
      Location: NEDARIM_WIDGET_SRC,
      'Cache-Control': 'no-store, max-age=0',
    },
  })
}
