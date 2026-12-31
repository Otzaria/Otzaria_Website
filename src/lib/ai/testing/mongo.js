/**
 * MongoDB אמיתי לבדיקות האינטגרציה של ראוטי צ'אט ה-AI (mongodb-memory-server-core, standalone כמו בייצור).
 * כמו lib/corrections/testing/mongo.js, אבל עם זמן עלייה ארוך (במחשב איטי mongod עולה ב-10–15 שניות),
 * ורק עם מודלי ה-AI. אם הבינארי אינו זמין — הבדיקות מסומנות skip עם הסיבה, לא "עוברות".
 */
import mongoose from 'mongoose'
import AiConversation from '../../../models/AiConversation.js'
import AiMessage from '../../../models/AiMessage.js'
import AiAttachment from '../../../models/AiAttachment.js'
import AiAuditLog from '../../../models/AiAuditLog.js'
import AiUsage from '../../../models/AiUsage.js'
import AiUserLimit from '../../../models/AiUserLimit.js'

const MODELS = [AiConversation, AiMessage, AiAttachment, AiAuditLog, AiUsage, AiUserLimit]

export async function startAiMongo() {
  let server
  try {
    const { MongoMemoryServer } = await import('mongodb-memory-server-core')
    server = await MongoMemoryServer.create({ instance: { launchTimeout: 90_000 } })
  } catch (err) {
    if (process.env.REQUIRE_MONGODB_TESTS === '1') throw err
    return { skip: `MongoDB לא זמין לבדיקות: ${err?.message}` }
  }
  await mongoose.connect(server.getUri(), { dbName: 'ai_chat_test' })
  await Promise.all(MODELS.map((m) => m.syncIndexes()))
  return {
    skip: false,
    async reset() {
      await Promise.all(MODELS.map((m) => m.deleteMany({})))
    },
    async stop() {
      await mongoose.disconnect()
      await server.stop()
    },
  }
}
