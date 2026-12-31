// @vitest-environment node
// המייל למציע ספר: הנוסח לפי ההחלטה, ההפניה לאזור האישי, בריחת HTML, ותקלת SMTP שלא נזרקת.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const smtp = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock('@/lib/smtp-transport', () => ({ createSmtpTransport: () => ({ sendMail: smtp.send }) }))
vi.mock('@/app/api/user/unsubscribe/route', () => ({ encryptToken: vi.fn() }))
vi.mock('@/models/User', () => ({ default: {} }))
vi.mock('@/lib/db', () => ({ default: vi.fn() }))

const { sendBookSuggestionReply } = await import('./emailService.js')
const mail = (over) => ({ to: 'u@example.com', bookName: 'אחי וראש', action: 'approve', reply: '', ...over })

describe('sendBookSuggestionReply', () => {
  beforeEach(() => {
    smtp.send.mockReset().mockResolvedValue({})
    process.env.NEXTAUTH_URL = 'https://otzaria.org'
  })

  it.each([['approve', 'הצעת הספר שלך אושרה'], ['reject', 'התקבלה תשובה על הצעת הספר שלך'], ['reply', 'תגובה חדשה על הצעת הספר שלך']])('%s', async (action, heading) => {
    expect(await sendBookSuggestionReply(mail({ action }))).toEqual({ sent: true })
    const sent = smtp.send.mock.calls[0][0]
    expect([sent.to, sent.subject]).toEqual(['u@example.com', `${heading}: אחי וראש`])
    expect(sent.html).toContain('https://otzaria.org/library/dashboard')
    expect(sent.html).toContain('בכל עת אפשר לראות')
    expect(sent.html).not.toContain('תגובת המנהלים:')
  })

  it('התגובה ושם הספר מוצגים כטקסט ולא כ-HTML', async () => {
    await sendBookSuggestionReply(mail({ reply: '<img src=x>', bookName: '<b>ספר</b>' }))
    const { html } = smtp.send.mock.calls[0][0]
    expect(html).toContain('&lt;img src=x&gt;')
    expect(html).not.toContain('<b>ספר</b>')
  })

  it('תקלת SMTP — מוחזרת ולא נזרקת', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    smtp.send.mockRejectedValue(new Error('down'))
    expect(await sendBookSuggestionReply(mail())).toEqual({ sent: false, error: 'down' })
    log.mockRestore()
  })
})
