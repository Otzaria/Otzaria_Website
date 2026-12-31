import { NextResponse } from 'next/server'
import { getBookEditorRelease, ReleaseNotFoundError, RELEASE_CACHE_CONTROL } from '@/lib/githubReleases'

export const dynamic = 'force-dynamic'

/** ציבורי: קובצי ההורדה של עורך הספרים לשולחן העבודה, לחלון ההורדה שב-/library/books */
export async function GET() {
  try {
    const release = await getBookEditorRelease()
    return NextResponse.json(release, { headers: { 'Cache-Control': RELEASE_CACHE_CONTROL } })
  } catch (error) {
    if (error instanceof ReleaseNotFoundError) {
      return NextResponse.json({ error: 'לא נמצאה גרסה להורדה' }, { status: 404 })
    }
    console.error('Error fetching book editor releases:', error)
    return NextResponse.json({ error: 'טעינת הגרסאות נכשלה' }, { status: 500 })
  }
}
