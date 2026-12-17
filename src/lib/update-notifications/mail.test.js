// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { buildUpdateNotificationMail } from './mail';
import { verifySubscriptionToken } from './tokens';

const env = { NEXTAUTH_SECRET: 'test-secret', NEXTAUTH_URL: 'https://otzaria.test', SMTP_FROM: 'updates@otzaria.test', APP_REPORTS_REPLY_DOMAIN: 'reply.otzaria.test' };
const subscription = { _id: '1234567890abcdef12345678', email: 'reader@example.test', topic: 'library', nonce: 'once', confirmationExpiresAt: new Date('2026-12-02T12:00:00Z') };
const job = { kind: 'publication', eventKey: 'library:v42', title: 'עדכון ספרייה', version: 'v42', content: 'התווספו: ספר א, ספר ב\nהשתנה: ספר ג\n<script>alert(1)</script>', publishedAt: new Date('2026-11-30'), sourceUrl: 'https://github.com/Otzaria/SeforimLibrary/releases/tag/v42' };

describe('update mail', () => {
  it('contains the details and topic-specific email removal in text/plain without remote images', () => {
    const mail = buildUpdateNotificationMail({ job, subscription, env });
    expect(mail.text).toContain('התווספו: ספר א, ספר ב');
    expect(mail.text).toContain('השתנה: ספר ג');
    expect(mail.text).toContain('גרסה: v42');
    expect(mail.text).toContain(mail.replyTo);
    expect(mail.headers['List-Unsubscribe']).toContain(`mailto:${mail.replyTo}`);
    expect(mail.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(mail.html).not.toMatch(/<script|<img|<iframe/);
    expect(mail.html).toContain('&lt;script&gt;');
    expect(mail.html).toContain('dir="rtl"');
    expect(buildUpdateNotificationMail({ job, subscription, env }).messageId).toBe(mail.messageId);
  });

  it('confirmation uses a separate token and does not claim enrollment before reply', () => {
    const mail = buildUpdateNotificationMail({ job: { ...job, kind: 'confirmation' }, subscription, env });
    const token = mail.replyTo.slice(2).split('@')[0];
    expect(verifySubscriptionToken(token, subscription, 'confirm', env.NEXTAUTH_SECRET)).toBe(true);
    expect(verifySubscriptionToken(token, subscription, 'unsubscribe', env.NEXTAUTH_SECRET)).toBe(false);
    expect(mail.text).toContain('עד לאישור לא יישלחו עדכונים');
    expect(mail.text).toContain('לנושא הזה בלבד');
    expect(mail.text).toContain('שעון ישראל');
    expect(mail.text).not.toContain('גם תשובה להודעה זו מסירה');
  });
});
