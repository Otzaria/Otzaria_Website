// ה-layout של צ'אט ה-AI (/library/ai/**) — Server Component: שער ההרשאה, וה-store של הצ'אט (AiChatShell)
// שנשאר חי במעבר בין "שיחה חדשה" לשיחה עצמה (ראו aiChatStore.js). המסך ממלא את החלון — LibraryChrome
// (isFullScreenAppPath) מוותר על הפוטר ועל גלילת הדף.
import 'katex/dist/katex.min.css'
import AiChatShell from '@/components/ai/AiChatShell'
import { requireAiPage } from './requireAiPage'

export const metadata = {
  title: 'Otzaria AI',
  robots: { index: false, follow: false },
}

export default async function AiChatLayout({ children }) {
  const session = await requireAiPage('/library/ai')
  return <AiChatShell viewerName={session.user.name || ''}>{children}</AiChatShell>
}
