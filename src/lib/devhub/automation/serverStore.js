/**
 * ה-store המשותף של אוטומציית אזור המפתחים בצד השרת (Mongo, collection אחד `devhub_automation`) — מופע אחד לתהליך, נוצר בעצלות.
 * משמש עמודי שרת וראוטים; הלוגיקה עצמה (store.js) נבדקת עם כפיל זיכרון.
 */
import connectDB from '../../db.js'
import { createMongoStore } from './store.js'

let store
export function getAutomationStore() {
  store ??= createMongoStore({ getCollection: async () => (await connectDB()).connection.collection('devhub_automation') })
  return store
}
