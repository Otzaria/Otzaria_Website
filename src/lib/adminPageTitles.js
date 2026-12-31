// כותרות הלשונית של מסכי הניהול — אותם שמות כמו בסרגל (adminNav), ממקור אחד. לוגיקה טהורה.
import { adminScreenTitle } from './adminNav.js'
import { VIEW_LABELS } from './adminPlugins/pluginsQuery.js'
import { libraryTitle } from './pageTitle.js'

export const ADMIN_AREA = 'ניהול'

/** מסך לפי מזהה הפריט בסרגל: "משתמשים – ניהול | ספריית אוצריא" */
export function adminPageTitle(id) {
  return libraryTitle(adminScreenTitle(id), ADMIN_AREA)
}

/** מסך התוספים לפי התצוגה (?view=) */
export function adminPluginsTitle(view) {
  return libraryTitle(VIEW_LABELS[view], 'תוספים', ADMIN_AREA)
}

/** מסך ההודעות לפי הלשונית (?view=) */
export function adminMessagesTitle(view) {
  if (view === 'reminders') return adminPageTitle('reminders')
  if (view === 'sent') return libraryTitle('הודעות שנשלחו', ADMIN_AREA)
  return adminPageTitle('messages')
}
