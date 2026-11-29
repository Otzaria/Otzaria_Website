/**
 * לקוח GitHub מדומה לבדיקות של אזור המפתחים (באותו ממשק כמו github.js: rest / restStatus / graphql).
 * routes.rest — מפה מתחילית נתיב לתשובה (או פונקציה של הנתיב); routes.graphql — פונקציה (query, vars).
 * כל קריאה נרשמת ב-calls, כדי לבדוק שלא נשלחה בקשה מיותרת (למשל בדיקת הרשאה בלי חשבון מקושר).
 */
export function createFakeGithub({ rest = {}, status = {}, graphql = () => null } = {}) {
  // לבדיקות בלבד: נתוני דמה לעולם לא יוצגו כנתונים אמיתיים (נבדק גם ב-testingIsolation.test.mjs)
  if (process.env.NODE_ENV === 'production') throw new Error('fakeGithub is test-only and must not run in production')
  const calls = []
  const match = (table, path) => {
    const key = Object.keys(table).filter((k) => path.startsWith(k)).sort((a, b) => b.length - a.length)[0]
    if (key === undefined) return undefined
    const v = table[key]
    return typeof v === 'function' ? v(path) : v
  }
  return {
    calls,
    async rest(path) {
      calls.push({ kind: 'rest', path })
      const v = match(rest, path)
      if (v === undefined) throw Object.assign(new Error(`no fake for ${path}`), { status: 404 })
      if (v instanceof Error) throw v
      return v
    },
    async restStatus(path) {
      calls.push({ kind: 'status', path })
      return match(status, path) ?? { status: 404, data: null }
    },
    async graphql(query, variables) {
      calls.push({ kind: 'graphql', query, variables })
      const v = await graphql(query, variables)
      if (v instanceof Error) throw v
      return v
    },
  }
}

/** רשימת מאגרי ארגון לדוגמה: שם → פרטי */
export function orgRepos(map) {
  return Object.entries(map).map(([name, isPrivate]) => ({ name, private: isPrivate, archived: false }))
}
