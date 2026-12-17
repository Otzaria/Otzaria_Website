// @vitest-environment node
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server'

// ה-proxy מול מפתח-גישה של תוכנת-הספר: withAuth האמיתי של next-auth (בלי session — אין JWT)
// מפנה כל נתיב מוגן להתחברות; רק Bearer ppt_… לנתיבי הניהול של הגהת-העמודים (חוץ מניהול
// המפתחות) עובר לראוט — שם המפתח נבדק. חסימת השבת חלה גם על בקשות במפתח.
// שער-השבת מדומה (בלעדיו — בקשה ל-Hebcal).

const { isAssurBemlacha } = vi.hoisted(() => ({ isAssurBemlacha: vi.fn() }))
vi.mock('@/lib/shabbat-cache', () => ({ shabbatGate: { isAssurBemlacha } }))

import proxy, { config } from './proxy'
import { shabbatBlock } from '@/lib/servicePlugins/http'

const TOKEN = `ppt_${'Ab9-_'.repeat(8)}xyz`
const event = { waitUntil: () => {} }
const call = (path, authorization) =>
  proxy(new NextRequest(`http://localhost:3000${path}`, { headers: authorization ? { authorization } : {} }), event)

const passed = (res) => res.headers.get('x-middleware-next') === '1'
const toLogin = (res) => res.status === 307 && /\/auth\/login\?callbackUrl=/.test(res.headers.get('location') || '')

// שבת 28.11.2026 12:00 בירושלים (Hebcal המדומה: אסור במלאכה). צאת הכוכבים ב-17:14:21.426 — בעוד 18,861.426 שניות;
// Retry-After ו-retryAt — עד אליה (shabbat-retry.js), לא "בעוד שעה".
const SHABBAT_END = '2026-11-28T15:14:21.426Z'
const duringShabbat = (at = '2026-11-28T10:00:00Z') => {
  isAssurBemlacha.mockResolvedValue(true)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(at))
}

beforeAll(() => {
  process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || 'test-secret-for-proxy'
})
beforeEach(() => {
  isAssurBemlacha.mockResolvedValue(false)
  // תאריך קבוע מחוץ לחלון ההשבתה המתוזמנת (lib/scheduledOutage.js) — אחרת הטסטים תלויים בשעון האמיתי
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-01T10:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('proxy — מפתח-גישה של תוכנת-הספר', () => {
  it('Bearer ppt_ בלי session עובר לראוטי הניהול של הגהת-העמודים', async () => {
    for (const path of [
      '/api/admin/page-proof',
      '/api/admin/page-proof/submissions',
      '/api/admin/page-proof/submissions/64b7f0c2a1b2c3d4e5f60001',
      '/api/admin/page-proof/books/gAbc12345/fixes',
      '/api/admin/page-proof/books/gAbc12345/submissions',
      '/api/admin/page-proof/books/gAbc12345/pages',
      // PATCH (השהיה) מקבל מפתח; DELETE באותו נתיב עונה 401 בראוט עצמו
      '/api/admin/page-proof/books/gAbc12345',
      '/api/admin/page-proof/import',
    ]) {
      expect(passed(await call(path, `Bearer ${TOKEN}`)), path).toBe(true)
    }
  })

  it('ניהול המפתחות ושאר האתר — הפניה להתחברות, כמו בלי מפתח', async () => {
    for (const path of ['/api/admin/page-proof/tokens', '/api/admin/page-proof/tokens/64b7f0c2a1b2c3d4e5f60001', '/api/admin/users', '/api/admin/books', '/api/page-proof', '/library/admin/page-proof']) {
      expect(toLogin(await call(path, `Bearer ${TOKEN}`)), path).toBe(true)
    }
  })

  it('בלי מפתח, או Bearer שאינו ppt_ — ההתנהגות הקיימת (הפניה להתחברות)', async () => {
    expect(toLogin(await call('/api/admin/page-proof'))).toBe(true)
    expect(toLogin(await call('/api/admin/page-proof', 'Bearer abc.def.ghi'))).toBe(true)
    expect(toLogin(await call('/api/admin/page-proof', 'Basic dXNlcjpwYXNz'))).toBe(true)
    // נתיב ציבורי — עובר כמו תמיד, עם מפתח או בלעדיו
    expect(passed(await call('/api/plugins/search'))).toBe(true)
    expect(passed(await call('/api/plugins/search', `Bearer ${TOKEN}`))).toBe(true)
  })

  it('בשבת/יו"ט — 503 JSON גם לבקשה במפתח', async () => {
    duringShabbat()
    const res = await call('/api/admin/page-proof', `Bearer ${TOKEN}`)
    expect(res.status).toBe(503)
    expect(res.headers.get('retry-after')).toBe('18862')
    expect(await res.json()).toMatchObject({ error: 'shabbat', retryAt: SHABBAT_END })
  })
})

describe('proxy — דף החסימה (HTML)', () => {
  it('בשבת/יו"ט — דף HTML עם Retry-After עד צאת השבת ו-no-store', async () => {
    duringShabbat()
    const res = await call('/library')
    expect(res.status).toBe(503)
    expect(res.headers.get('content-type')).toMatch(/text\/html/)
    expect(res.headers.get('retry-after')).toBe('18862')
    expect(res.headers.get('cache-control')).toMatch(/no-store/)
  })
})

describe('proxy — /api/worker (עובד OCR מקומי)', () => {
  const paths = ['/api/worker/v1/jobs', '/api/worker/v1/jobs/64b7f0c2a1b2c3d4e5f60001/input']

  it('בימי חול — עובר לראוט כמו שהוא (בלי redirect להתחברות, גם בלי Bearer)', async () => {
    for (const path of paths) {
      expect(passed(await call(path)), path).toBe(true)
      expect(passed(await call(path, 'Bearer abc')), path).toBe(true)
    }
  })

  it('בשבת/יו"ט — לא מוחרג: 503 JSON עם Retry-After ו-retryAt עד צאת השבת, ו-no-store (לא HTML ולא redirect)', async () => {
    duringShabbat()
    for (const path of paths) {
      const res = await call(path, 'Bearer abc')
      expect(res.status, path).toBe(503)
      expect(res.headers.get('content-type')).toMatch(/application\/json/)
      expect(res.headers.get('retry-after')).toBe('18862')
      expect(res.headers.get('cache-control')).toMatch(/no-store/)
      expect(res.headers.get('location')).toBeNull()
      expect(await res.json()).toEqual({ error: 'shabbat', message: 'הדף אינו פעיל בשבת ובימים טובים לפי שעון ירושלים', retryAt: SHABBAT_END })
    }
  })

  it('השבת שאחריה: שישי 4.12.2026 17:00 בירושלים — עד מוצאי שבת 5.12 (17:14:20.619), יותר מיממה', async () => {
    duringShabbat('2026-12-04T15:00:00Z')
    const res = await call(paths[0], 'Bearer abc')
    expect(res.headers.get('retry-after')).toBe('87261')
    expect((await res.json()).retryAt).toBe('2026-12-05T15:14:20.619Z')
  })

  it('Hebcal עוד חוסם דקה וחצי אחרי צאת הכוכבים (מטמון): Retry-After 60 ו-retryAt בעוד דקה, לא בעבר', async () => {
    duringShabbat('2026-11-28T15:15:51.426Z')
    const res = await call(paths[0], 'Bearer abc')
    expect(res.status).toBe(503)
    expect(res.headers.get('retry-after')).toBe('60')
    expect((await res.json()).retryAt).toBe('2026-11-28T15:16:51.426Z')
  })
})

describe('proxy — מפתח-גישה של צורת הדף (tht_)', () => {
  const THT = `tht_${'Ab9-_'.repeat(8)}xyz`

  it('Bearer tht_ בלי session עובר לראוטי הניהול של צורת הדף', async () => {
    for (const path of [
      '/api/admin/tzurat-hadaf/stats',
      '/api/admin/tzurat-hadaf/export',
      '/api/admin/tzurat-hadaf/uploads',
      '/api/admin/tzurat-hadaf/uploads/64b7f0c2a1b2c3d4e5f60001/chunks/3',
      '/api/admin/tzurat-hadaf/sync',
    ]) {
      expect(passed(await call(path, `Bearer ${THT}`)), path).toBe(true)
    }
  })

  it('ניהול המפתחות, שאר הניהול והמתנדב — הפניה להתחברות; ppt_ אינו פותח את צורת הדף ולהפך', async () => {
    for (const path of ['/api/admin/tzurat-hadaf/tokens', '/api/admin/tzurat-hadaf/tokens/64b7f0c2a1b2c3d4e5f60001', '/api/admin/page-proof', '/library/admin/tzurat-hadaf']) {
      expect(toLogin(await call(path, `Bearer ${THT}`)), path).toBe(true)
    }
    expect(toLogin(await call('/api/admin/tzurat-hadaf/stats', `Bearer ${TOKEN}`))).toBe(true)
    expect(toLogin(await call('/api/admin/tzurat-hadaf/stats'))).toBe(true)
    // אזור המתנדב מוסתר: גם מפתח tht_ מקבל 404, לא הפניה להתחברות
    expect(await call('/api/tzurat-hadaf/fast', `Bearer ${THT}`)).toHaveProperty('status', 404)
  })
})

describe('proxy — תוספי שירות', () => {
  const PID = '64b7f0c2a1b2c3d4e5f60001'

  it('דף ניהול השירות דורש התחברות; דף התוסף והקטגוריות נשארים ציבוריים', async () => {
    expect(toLogin(await call(`/plugins/${PID}/service`))).toBe(true)
    expect(toLogin(await call(`/plugins/${PID.toUpperCase()}/service`))).toBe(true)
    for (const path of [`/plugins/${PID}`, '/plugins/category/service', `/plugins/${PID}/services`]) {
      expect(passed(await call(path)), path).toBe(true)
    }
  })

  it('ה-API של תוספי השירות אינו מופנה להתחברות (ציבורי ונתיבי המתווך)', async () => {
    for (const path of [`/api/service-plugins/${PID}`, '/api/service-plugins/worker/claim']) {
      expect(passed(await call(path, 'Bearer worker-secret')), path).toBe(true)
    }
  })

  it('העלאת קובצי הגשה מוחרגת מה-proxy (שהיה מעתיק את כל הגוף לזיכרון); שאר ה-API והדפים לא', () => {
    const matches = (url) => unstable_doesMiddlewareMatch({ config, url })
    const RID = '64b7f0c2a1b2c3d4e5f60002'
    for (const key of ['plugin', 'native0', 'native7']) {
      expect(matches(`/api/service-plugins/${PID}/drafts/${RID}/assets/${key}`), key).toBe(false)
    }
    for (const url of [
      '/api/service-plugins/worker/claim', `/api/service-plugins/${PID}`, `/api/service-plugins/${PID}/drafts`,
      `/api/service-plugins/${PID}/drafts/${RID}`, `/api/service-plugins/${PID}/drafts/${RID}/seal`,
      `/api/service-plugins/${PID}/download/${RID}/plugin`, '/api/admin/plugins', '/api/plugins/search', '/api/cron/x',
      `/plugins/${PID}/service`, '/library/admin',
    ]) {
      expect(matches(url), url).toBe(true)
    }
    expect(matches('/_next/static/chunk.js')).toBe(false)
  })

  it('שער השבת של ראוט ההעלאה עונה בדיוק כמו ה-proxy', async () => {
    duringShabbat()
    const fromProxy = await call('/api/service-plugins/worker/claim')
    const fromRoute = await shabbatBlock()
    expect(fromRoute.status).toBe(fromProxy.status)
    for (const h of ['cache-control', 'retry-after']) expect(fromRoute.headers.get(h), h).toBe(fromProxy.headers.get(h))
    expect(fromRoute.headers.get('retry-after')).toBe('18862')
    expect(await fromRoute.json()).toEqual(await fromProxy.json())
    isAssurBemlacha.mockResolvedValue(false)
    expect(await shabbatBlock()).toBeNull()
  })

  it('בשבת/יו"ט — גם נתיבי המתווך נחסמים (503)', async () => {
    duringShabbat()
    const res = await call('/api/service-plugins/worker/claim', 'Bearer worker-secret')
    expect(res.status).toBe(503)
  })
})

describe('proxy — אזור המפתחים כבוי (DEVELOPER_HUB_ENABLED)', () => {
  // library/loading.jsx עוטף את הדפים ב-Suspense, ולכן notFound() ב-layout של האזור יוצא כ-200 עם תוכן "לא נמצא"
  // (soft 404). השער ב-proxy מחזיר 404 אמיתי לפני שהעמוד מתחיל להיבנות.
  const withSession = async (path) => {
    const { encode } = await import('next-auth/jwt')
    const jwt = await encode({ secret: process.env.NEXTAUTH_SECRET, token: { id: 'u1', sub: 'u1', role: 'developer', roles: ['developer'] } })
    return proxy(new NextRequest(`http://localhost:3000${path}`, { headers: { cookie: `next-auth.session-token=${jwt}` } }), event)
  }
  const saved = process.env.DEVELOPER_HUB_ENABLED
  afterEach(() => { if (saved === undefined) delete process.env.DEVELOPER_HUB_ENABLED; else process.env.DEVELOPER_HUB_ENABLED = saved })

  it('כבוי — כל /library/developers/** נשלח לדף 404 של האתר (rewrite לנתיב שאינו קיים)', async () => {
    delete process.env.DEVELOPER_HUB_ENABLED
    for (const path of ['/library/developers', '/library/developers/tasks', '/library/developers/queues/logs']) {
      const res = await withSession(path)
      expect(res.headers.get('x-middleware-rewrite'), path).toMatch(/\/developers-hub-disabled$/)
    }
  })

  it('כבוי — גם אורח מקבל את נתיב ה-404 ולא הפניה להתחברות', async () => {
    delete process.env.DEVELOPER_HUB_ENABLED
    for (const path of ['/library/developers', '/library/developers/repos', '/library/developers/tasks']) {
      const res = await call(path)
      expect(res.headers.get('x-middleware-rewrite')).toMatch(/\/developers-hub-disabled$/)
      expect(res.headers.get('location')).toBeNull()
    }
    process.env.DEVELOPER_HUB_ENABLED = '1'
    expect(toLogin(await call('/library/developers/repos'))).toBe(true)
  })

  it('דלוק — עובר כרגיל; נתיב שרק מתחיל באותן אותיות אינו מושפע', async () => {
    process.env.DEVELOPER_HUB_ENABLED = '1'
    expect(passed(await withSession('/library/developers/tasks'))).toBe(true)
    delete process.env.DEVELOPER_HUB_ENABLED
    expect((await withSession('/library/developersX')).headers.get('x-middleware-rewrite')).toBeNull()
  })
})

describe('proxy — השבתה מתוזמנת (17.12.2026, 21:00–22:30 בירושלים)', () => {
  const during = () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-17T19:30:00Z')) // 21:30 בירושלים
  }

  it('דף: 503 עם הדף המעוצב ו-Retry-After עד 22:30, גם לבוט', async () => {
    during()
    for (const ua of [undefined, 'Googlebot']) {
      const res = await proxy(new NextRequest('http://localhost:3000/about', { headers: ua ? { 'user-agent': ua } : {} }), event)
      expect(res.status).toBe(503)
      expect(res.headers.get('retry-after')).toBe('3600')
      expect(await res.text()).toContain('אתר ופורום אוצריא מושבתים')
    }
  })

  it('API: 503 JSON; cron, auth ובדיקת הבריאות של הפריסה — עוברים', async () => {
    during()
    const res = await call('/api/plugins')
    expect(res.status).toBe(503)
    expect((await res.json()).error).toBe('scheduled_outage')
    for (const path of ['/api/cron/x', '/api/auth/session', '/api/dicta/health']) {
      // עובר הלאה: או next() או (ב-auth) undefined של withAuth — אך לא 503 של ההשבתה
      expect((await call(path))?.status, path).not.toBe(503)
    }
  })

  it('מחוץ לחלון — הכול עובר', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-17T20:30:00Z'))
    expect(passed(await call('/about'))).toBe(true)
  })
})
