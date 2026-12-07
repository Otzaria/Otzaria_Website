'use client'

import { useRouter } from 'next/navigation'
import Notice from '@/components/ui/Notice'
import RelativeTime from '@/components/ui/RelativeTime'
import Ltr from '@/components/ui/Ltr'
import FreeTasksView from './FreeTasksView'

/**
 * מסך "משימות פנויות" (§32): FreeTasksView + כפתור "קח לטיפולי" מחוברים לעמוד. אחרי לקיחה / שחרור מוצלחים — רענון הנתונים מהשרת
 * (router.refresh). שלמות הרשימה מוצגת תמיד: רשימה חלקית אינה מוצגת כשלמה. אחראי הניתוב (תווית route:<תור>) מוצג בנפרד מהמפתח
 * המבצע, ואינו מוציא משימה מהרשימה.
 * @param {{ model: object, partial: boolean, reasons: {code:string, he:string, affectsCompleteness?:boolean}[], fetchedAt?: string, claimsFailed?: boolean,
 *   takeEnabled?: boolean }} props
 */
export default function FreeTasksScreen({ model, partial, reasons, fetchedAt, claimsFailed = false }) {
  const router = useRouter()
  const incomplete = reasons.filter((r) => r.affectsCompleteness !== false)
  return (
    <div className="flex flex-col gap-4">
      <Notice tone="info" role={null} title="אחראי ניתוב אינו המפתח שמבצע">
        אחראי ניתוב נקבע לפי התווית <Ltr className="font-mono">route:&lt;תור&gt;</Ltr> (או, כשאין תור, לפי מתחזקי המאגר — "לפי פעילות, לא רשמי").
        הוא מוצג בנפרד, ומשימה עם אחראי ניתוב עדיין פנויה לקיחה. מפתח מבצע הוא מי שמשויך ל-issue ב-GitHub.
      </Notice>
      {partial && (
        <Notice tone="warning" role="alert" title="הרשימה חלקית, לא כל המשימות נטענו">
          <ul className="list-disc ps-5">{incomplete.map((r) => <li key={r.code}>{r.he}</li>)}</ul>
        </Notice>
      )}
      {claimsFailed && <Notice tone="warning" role="alert">לא הצלחנו לטעון בקשות לקיחה שממתינות לאישור. ייתכן שחלק מהמשימות מסומנות כפנויות אף שיש עליהן בקשה.</Notice>}
      {fetchedAt && <p className="text-label-md text-on-surface-variant"><RelativeTime date={fetchedAt} prefix="נכון ל" /></p>}
      <FreeTasksView model={model} onChanged={() => router.refresh()} />
    </div>
  )
}
