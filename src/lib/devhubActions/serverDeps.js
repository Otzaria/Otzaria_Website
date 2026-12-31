// הגנות משותפות לכל מסלול שמריץ handleDevhubAction בשרת: הגבלת קצב למשתמש (מונה אחד משותף בין המסלולים, כך שאי אפשר
// לעקוף את התקרה דרך /automation או /automation/rules), יומן פעולות, וראיית פיילוט להעברת דיווח אמיתי (נכשל סגור בלעדיה).
import connectDB from '@/lib/db'
import { getAutomationStore } from '@/lib/devhub/automation/serverStore'
import { loadPilotEvidence } from '@/lib/devhub/transfer/pilotEvidence'
import { createMongoActionRateLimiter } from './rateLimit'

const mongoCollection = (name) => async () => (await connectDB()).connection.collection(name)

export const actionRateLimit = createMongoActionRateLimiter({ getCollection: mongoCollection('devhub_action_rate') })

export const actionAudit = { write: async (entry) => (await mongoCollection('devhub_action_audit')()).insertOne({ ...entry, at: new Date(entry.at) }) }

// ראיית הפיילוט להעברת דיווח אמיתי נקראת ממסד האתר, לא מדגל סביבה (ראו devhub/transfer/pilotEvidence.js)
export const actionTransferPilot = { load: () => loadPilotEvidence({ store: getAutomationStore() }) }
