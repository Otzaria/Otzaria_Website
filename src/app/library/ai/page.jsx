// /library/ai — שיחה חדשה. ההרשאה נבדקת גם כאן (לא רק ב-layout): דף נטען גם בניווט שבו ה-layout לא רץ שוב.
import NewChatScreen from '@/components/ai/NewChatScreen'
import { requireAiPage } from './requireAiPage'

export const dynamic = 'force-dynamic'

export default async function AiNewChatPage() {
  await requireAiPage('/library/ai')
  return <NewChatScreen />
}
