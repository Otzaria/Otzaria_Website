import EmptyState from '@/components/ui/EmptyState'
import Notice from '@/components/ui/Notice'
import Ltr from '@/components/ui/Ltr'

/**
 * מצבי החיבור ל-GitHub בלשוניות שתלויות בו. אין כאן אף פעם נתוני דוגמה: בלי טוקן — "לא מוגדר" מפורש.
 */

/** לא הוגדר טוקן קריאה בשרת (GITHUB_DEVHUB_TOKEN) */
export function GithubNotConfigured({ section }) {
  return (
    <EmptyState
      icon="cloud_off"
      title={`${section}: לא מוגדר`}
      description={(
        <>
          החיבור ל-GitHub לא הוגדר בשרת (<Ltr className="font-mono">GITHUB_DEVHUB_TOKEN</Ltr>), ולכן אין נתונים להצגה.
          הנתונים בלשונית הזו מגיעים רק מ-GitHub, בלי נתוני דוגמה.
        </>
      )}
    />
  )
}

/** הטעינה מ-GitHub נכשלה (רשת, מגבלת קצב, טוקן לא תקין) */
export function GithubLoadError({ section }) {
  return (
    <EmptyState
      icon="sync_problem"
      title={`${section}: הטעינה מ-GitHub נכשלה`}
      description="ייתכן ש-GitHub אינו זמין כרגע או שהגענו למגבלת הבקשות. נסו שוב בעוד דקה."
      role="alert"
    />
  )
}

/** מה הצופה רואה: ציבורי בלבד, או גם מאגרים פרטיים שלחשבון המקושר יש בהם הרשאה */
export function VisibilityNote({ login }) {
  return login ? (
    <Notice tone="info" role={null}>
      מוצגים מאגרים ציבוריים, ומאגרים פרטיים שלחשבון <Ltr>{login}</Ltr> יש בהם הרשאה. הנתונים מתעדכנים מ-GitHub כל דקה.
    </Notice>
  ) : (
    <Notice tone="info" role={null}>
      מוצגים מאגרים ציבוריים בלבד (אין חשבון GitHub מקושר). הנתונים מתעדכנים מ-GitHub כל דקה.
    </Notice>
  )
}
