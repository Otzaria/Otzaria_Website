/**
 * אירועי ריצה בתוך התהליך: הריצה (agent.js) מפרסמת, ותשובת ה-SSE של מי ששלח את ההודעה מאזינה.
 * ריצה ממשיכה גם כשהדפדפן נסגר — האירועים פשוט לא נשלחים לאף אחד, וההודעות נשמרות ב-DB.
 * משתמשים אחרים באותה שיחה מקבלים את העדכונים דרך /events (קריאה מה-DB), כך שזה עובד גם בכמה תהליכים.
 */
import { EventEmitter } from 'events'

const emitters = new Map()

/** @param {string} runId */
export function runEmitter(runId) {
  let e = emitters.get(runId)
  if (!e) {
    e = new EventEmitter()
    e.setMaxListeners(20)
    e.history = []
    emitters.set(runId, e)
  }
  return e
}

/**
 * פרסום אירוע. נשמר גם בהיסטוריה קצרה, כדי שמאזין שהתחבר רגע אחרי תחילת הריצה לא יפספס את ההתחלה.
 * @param {string} runId
 * @param {string} event
 * @param {any} data
 */
export function publish(runId, event, data) {
  const e = runEmitter(runId)
  if (event !== 'text' && event !== 'thinking') e.history.push([event, data])
  e.emit('event', event, data)
  if (event === 'done') {
    // מנקים אחרי שהמאזינים קיבלו את סוף הריצה
    setTimeout(() => emitters.delete(runId), 30_000).unref?.()
  }
}
