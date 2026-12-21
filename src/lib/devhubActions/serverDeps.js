// הגנות משותפות לכל מסלול שמריץ handleDevhubAction בשרת: הגבלת קצב למשתמש (מונה אחד משותף בין המסלולים, כך שאי אפשר
// לעקוף את התקרה דרך /automation או /automation/rules), יומן פעולות, וראיית פיילוט להעברת דיווח אמיתי (נכשל סגור בלעדיה).
import connectDB from '@/lib/db'
import { createMongoActionRateLimiter } from './rateLimit'

const mongoCollection = (name) => async () => (await connectDB()).connection.collection(name)

export const actionRateLimit = createMongoActionRateLimiter({ getCollection: mongoCollection('devhub_action_rate') })

export const actionAudit = { write: async (entry) => (await mongoCollection('devhub_action_audit')()).insertOne({ ...entry, at: new Date(entry.at) }) }

