'use client'

import InfoCard from '@/components/ui/InfoCard'
import Notice from '@/components/ui/Notice'
import ApiKeyCard from './ApiKeyCard'
import ConnectionCheck from './ConnectionCheck'

/**
 * לשונית "ספק API": הסבר קצר על החיוב, מפתח ה-API, מפתח ה-Admin (לא חובה) ובדיקת חיבור.
 * @param {{ settings: any, onReplace: (settings: any) => void }} props
 */
export default function ProviderTab({ settings, onReplace }) {
  return (
    <div className="flex flex-col gap-4">
      <InfoCard icon="info" title="איך החיוב עובד">
        <p>
          הצ&apos;אט משתמש ב-Claude API של Anthropic, בחשבון אחד לכל האתר. ה-API מחויב לפי שימוש (לפי כמות הטוקנים), בנפרד
          ממנוי Claude (Pro / Max): מנוי Max לא מכסה קריאות API ישירות, אבל כולל קרדיט חודשי ל-Claude Platform שאפשר להפנות
          לחשבון הזה. כדאי להגדיר גם תקרת הוצאה ב-Claude Console, בנוסף לתקרה החודשית שבלשונית &quot;כללי&quot;.
        </p>
      </InfoCard>
      {!settings.encryptionKeyConfigured && (
        <Notice tone="warning" title="אין מפתח הצפנה ייעודי בשרת">
          המפתחות שנשמרים כאן מוצפנים במפתח שנגזר מ-NEXTAUTH_SECRET. מומלץ להגדיר בשרת AI_SECRETS_KEY (מחרוזת אקראית ארוכה) —
          אחרת החלפת NEXTAUTH_SECRET תחייב להזין את המפתחות מחדש.
        </Notice>
      )}
      <ApiKeyCard field="api" info={settings.apiKey} onSaved={onReplace} />
      <ConnectionCheck lastCheck={settings.lastConnectionCheck} onChecked={onReplace} />
      <ApiKeyCard field="admin" info={settings.adminApiKey} onSaved={onReplace} />
    </div>
  )
}
