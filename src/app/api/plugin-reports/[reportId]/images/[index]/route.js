import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import { getFileFromGridFS } from '@/lib/gridfs-service'
import { handlePluginReportImageGet } from '@/lib/plugin-reports/image-handler'

export const dynamic = 'force-dynamic'

// תמונה מדיווח על תוסף: למנהל תוספים ולבעל התוסף בלבד. אין token ציבורי.
export async function GET(request, { params }) {
  const { reportId, index } = await params
  return handlePluginReportImageGet(
    request,
    { reportId: String(reportId), index: String(index) },
    {
      getSession: () => getServerSession(authOptions),
      readFile: getFileFromGridFS,
      baseUrl: process.env.NEXTAUTH_URL
    }
  )
}
