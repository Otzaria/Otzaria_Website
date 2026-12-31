// /library/ai/[id] — שיחה. התוכן נטען בדפדפן (GET /api/ai/conversations/[id]) ונשמר ב-store של ה-layout,
// כך שמעבר מ"שיחה חדשה" באמצע תשובה ממשיך את הזרם החי. ההרשאה נבדקת גם כאן.
import ConversationScreen from '@/components/ai/ConversationScreen'
import { requireAiPage } from '../requireAiPage'

// הכותרת המדויקת (נושא השיחה) נקבעת בדפדפן ב-ConversationScreen אחרי הטעינה
export const metadata = { title: 'שיחה · Otzaria AI' }

export const dynamic = 'force-dynamic'

export default async function AiConversationPage({ params }) {
  const { id } = await params
  await requireAiPage(`/library/ai/${encodeURIComponent(id)}`)
  // key — מסך נקי (גלילה, עריכה פתוחה) בכל מעבר בין שיחות; המצב עצמו ב-store
  return <ConversationScreen key={id} id={id} />
}
