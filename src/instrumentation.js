// Next.js קורא ל-register פעם אחת בעליית השרת (לכל runtime). רישום הזיכרון — רק ב-Node.js.
// הפירוט: src/lib/memoryTelemetry.js
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { startMemoryTelemetry } = await import('./lib/memoryTelemetry.js')
  startMemoryTelemetry()
}
