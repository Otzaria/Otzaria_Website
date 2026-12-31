// MongoDB אמיתי (mongod בתהליך נפרד, standalone כמו בייצור) לבדיקות האחסון של שירות הקליטה.
// בלי בינארי: null (הבדיקות לא מוגדרות, ובסיכום הן לא "עוברות" בשקט); REQUIRE_MONGODB_TESTS=1 הופך זאת לשגיאה.
import mongoose from 'mongoose'

// הדרייבר מגיע דרך mongoose (תלות ישירה), לא כתלות עקיפה של `mongodb`.
const { MongoClient } = mongoose.mongo

export async function startRealMongo() {
  let server
  try {
    const { MongoMemoryServer } = await import('mongodb-memory-server-core')
    server = await MongoMemoryServer.create()
  } catch (error) {
    if (process.env.REQUIRE_MONGODB_TESTS === '1') throw error
    console.warn(`[ingest] MongoDB אמיתי לא זמין, בדיקות ה-Mongo האמיתי לא הוגדרו: ${error?.message}`)
    return null
  }
  const uri = server.getUri()
  const client = await MongoClient.connect(uri)
  return {
    uri,
    db: (name) => client.db(name),
    async stop() { await client.close(); await server.stop() },
  }
}
