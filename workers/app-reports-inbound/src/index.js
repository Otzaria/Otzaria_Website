/**
 * Email Worker: תשובות של מדווחים (reply+<טוקן>@reply.otzaria.org) → האתר.
 *
 * המייל מפוענח כאן (postal-mime) ונשלח כ-JSON ל-POST /api/app-reports/inbound-email.
 * חוזה הסטטוסים (src/lib/app-reports/inbound-handler.js באתר):
 *   2xx           — נקלט (או כפול / מענה אוטומטי). סיום.
 *   404/413/422   — קבוע (טוקן לא מוכר, גדול מדי). המייל מועבר ל-FALLBACK_TO כדי שאדם יראה אותו.
 *   כל השאר       — זמני (כולל 503 של חסימת השבת באתר). נשמר ב-KV ונשלח שוב מה-cron של ה-Worker.
 */
import PostalMime from 'postal-mime';
import { CID_IMAGE_RE, bareContentId, decodeCidReference } from '../../../src/lib/app-reports/content-id.js';

const MAX_RAW_BYTES = 25 * 1024 * 1024;
const MAX_KV_VALUE_BYTES = 25 * 1024 * 1024;
const MAX_TEXT_CHARS = 200000;
const PENDING_TTL_SECONDS = 14 * 24 * 60 * 60;
const RETRY_BATCH = 50;
const PERMANENT = new Set([404, 413, 422]);
const REPLY_RE = /^reply\+[0-9a-f]{40}@/i;
const UPDATE_RE = /^(?:updates-(?:software|library|plugins)|[cu]\+[0-9a-f]{24}\.[0-9a-f]{32})@/i;
const HEADERS = ['auto-submitted', 'precedence', 'x-autoreply', 'x-autorespond', 'x-auto-response-suppress'];
// אותן תקרות כמו בצילומי המסך של הדיווח (src/lib/app-reports/validation.js באתר)
const MAX_IMAGES = 5;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGES_TOTAL_BYTES = 20 * 1024 * 1024;
const IMAGE_MAGIC = [[0x89, 0x50, 0x4e, 0x47], [0xff, 0xd8, 0xff], [0x47, 0x49, 0x46, 0x38]];

// הסיבה נכתבת בכותרת של המייל המועבר (forward שומר רק כותרות X-), ונראית בתיבה ב"הצגת המקור".
// כך אפשר להבחין בתיבה בין מייל שה-Worker העביר לשם (ולמה) לבין מייל שהמדווח שלח אליה ישירות.
const FORWARD_REASON_HEADER = 'X-Otzaria-Forward-Reason';

async function forwardToHuman(message, env, reason) {
  if (!env.FALLBACK_TO) {
    throw new Error(`No FALLBACK_TO; email was not stored (${reason})`);
  }
  console.error(`Forwarding to FALLBACK_TO (${reason})`);
  try {
    await message.forward(env.FALLBACK_TO, new Headers({ [FORWARD_REASON_HEADER]: reason }));
    return;
  } catch (err) {
    // הכותרת היא רק לאבחון: אם ההעברה איתה נכשלה, מעבירים בלעדיה כמו קודם
    console.error(`Forward with reason header failed (${reason}):`, err?.message);
  }
  try {
    await message.forward(env.FALLBACK_TO);
  } catch (err) {
    console.error(`Forward failed (${reason}):`, err?.message);
    throw err;
  }
}

const decodedSize = (b64) => Math.floor((b64.length * 3) / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);

// לפי הבתים ולא לפי ה-MIME שהוצהר; האתר בודק שוב
function isImage(att) {
  if (typeof att.content !== 'string' || !att.content) return false;
  let head;
  try {
    head = atob(att.content.slice(0, 12));
  } catch {
    return false;
  }
  return IMAGE_MAGIC.some((magic) => magic.every((b, i) => head.charCodeAt(i) === b));
}

const isInline = (att) => att.disposition === 'inline' || (!att.disposition && Boolean(att.contentId));

/**
 * תמונות כ-base64, בתקרות: קודם המצורפות, אחר כך המוטמעות לפי מיקומן ב-HTML (התשובה החדשה למעלה).
 * מוטמעת שאינה מוצגת ב-HTML לא נשלחת. האתר מסנן את מה שבציטוט ובחתימה; attachments = מצורפים שלא נשלחו.
 */
function splitAttachments(list, html) {
  const images = [];
  let total = 0;
  let others = 0;
  const candidates = [];
  const inlinePositions = new Map();
  for (const match of html.matchAll(CID_IMAGE_RE)) {
    const id = decodeCidReference(match[1]);
    if (!inlinePositions.has(id)) inlinePositions.set(id, match.index);
  }
  for (const att of list) {
    const image = isImage(att);
    if (!image) {
      if (!isInline(att)) others += 1;
      continue;
    }
    if (!isInline(att)) {
      candidates.push({ att, inline: false, order: -1 });
      continue;
    }
    const at = att.contentId ? inlinePositions.get(bareContentId(att.contentId)) : undefined;
    if (at !== undefined) candidates.push({ att, inline: true, order: at });
  }
  candidates.sort((a, b) => a.order - b.order);
  for (const { att, inline } of candidates) {
    const size = decodedSize(att.content);
    if (images.length < MAX_IMAGES && size <= MAX_IMAGE_BYTES && total + size <= MAX_IMAGES_TOTAL_BYTES) {
      total += size;
      images.push({
        fileName: att.filename || '', mimeType: att.mimeType || '', data: att.content,
        inline, ...(inline ? { contentId: bareContentId(att.contentId) } : {}),
      });
    } else if (!inline) {
      others += 1;
    }
  }
  return { images, others };
}

async function buildPayload(message) {
  if (UPDATE_RE.test(message.to)) {
    // פקודות הרשמה מכילות את הנושא/הטוקן בכתובת בלבד; אין צורך לקרוא גוף או קבצים.
    const headers = {};
    for (const name of HEADERS) {
      const value = message.headers.get(name);
      if (value) headers[name] = value;
    }
    return {
      to: message.to, from: message.from, headers,
      messageId: message.headers.get('message-id') || `updates:${crypto.randomUUID()}`,
      receivedAt: new Date().toISOString(),
    };
  }
  const raw = await new Response(message.raw).arrayBuffer();
  const email = await PostalMime.parse(raw, { attachmentEncoding: 'base64' });
  const html = (email.html || '').slice(0, MAX_TEXT_CHARS);
  const { images, others } = splitAttachments(email.attachments || [], html);
  const headers = {};
  for (const name of HEADERS) {
    const value = message.headers.get(name);
    if (value) headers[name] = value;
  }
  return {
    to: message.to,
    from: message.from,
    subject: email.subject || '',
    messageId: email.messageId || message.headers.get('message-id') || null,
    text: (email.text || '').slice(0, MAX_TEXT_CHARS),
    // האתר צריך את ה-HTML גם כשיש טקסט, כדי לדעת אילו תמונות מוטמעות שייכות לתשובה החדשה
    html: !email.text || images.some((img) => img.inline) ? html : '',
    headers,
    attachments: others,
    images,
    receivedAt: new Date().toISOString(),
  };
}

/** @returns {Promise<{result:'ok'|'permanent'|'retry', status:number|null}>} status — תשובת האתר (null: לא הגיע אליו) */
async function deliver(payload, env) {
  let res;
  try {
    const endpoint = UPDATE_RE.test(payload.to) ? '/api/update-notifications/inbound-email' : '/api/app-reports/inbound-email';
    const siteUrl = env.SITE_URL;
    // סריקה אחת מהסוף; regex לא מעוגן היה חוזר על רצפי '/' פנימיים בזמן ריבועי.
    let end = siteUrl.length;
    while (end > 0 && siteUrl[end - 1] === '/') end -= 1;
    res = await fetch(`${siteUrl.slice(0, end)}${endpoint}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${env.INBOUND_SECRET}`,
        // ה-proxy של האתר אינו חוסם בוטים בשבת; ה-Worker אינו בוט ורוצה לקבל 503 ולנסות שוב
        'user-agent': 'otzaria-app-reports-inbound',
      },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.error('Site unreachable:', err?.message);
    return { result: 'retry', status: null };
  }
  if (res.ok) return { result: 'ok', status: res.status };
  if (PERMANENT.has(res.status)) return { result: 'permanent', status: res.status };
  console.error(`Site answered ${res.status}; will retry`);
  return { result: 'retry', status: res.status };
}

const pendingKey = (payload) => `pending:${payload.receivedAt}:${crypto.randomUUID()}`;

const worker = {
  // Preview בודק שה-bundle עולה, בלי אתר, תיבת מייל או KV של הייצור.
  async fetch(request, env) {
    if (env.PREVIEW_MODE === 'true' && request.method === 'GET' && new URL(request.url).pathname === '/health') {
      return Response.json({ mode: 'preview', emailDelivery: 'disabled' });
    }
    return new Response('Not found', { status: 404 });
  },

  async email(message, env) {
    if (env.PREVIEW_MODE === 'true') {
      message.setReject('Email delivery is disabled in this health-only Preview');
      return;
    }
    const known = REPLY_RE.test(message.to) || UPDATE_RE.test(message.to);
    if (!known || message.rawSize > MAX_RAW_BYTES) {
      await forwardToHuman(message, env, known ? 'too large' : 'not a reply address');
      return;
    }
    let payload;
    try {
      payload = await buildPayload(message);
    } catch (err) {
      console.error('Parse failed:', err?.message);
      await forwardToHuman(message, env, 'parse failed');
      return;
    }
    const { result, status } = await deliver(payload, env);
    if (result === 'retry') {
      const serialized = JSON.stringify(payload);
      // MIME בינארי תקין יכול להפוך ל-JSON/base64 גדול מתקרת הערך של KV.
      if (serialized.length > MAX_KV_VALUE_BYTES || new TextEncoder().encode(serialized).byteLength > MAX_KV_VALUE_BYTES) {
        console.error('Retry payload exceeds KV limit; forwarding original email to human');
        await forwardToHuman(message, env, 'retry payload exceeds KV limit');
        return;
      }
      try {
        await env.PENDING.put(pendingKey(payload), serialized, { expirationTtl: PENDING_TTL_SECONDS });
      } catch (error) {
        console.error('Retry storage failed; forwarding original email to human:', error?.message);
        await forwardToHuman(message, env, 'retry storage failed');
      }
    } else if (result === 'permanent') {
      await forwardToHuman(message, env, `rejected by site (HTTP ${status})`);
    }
  },

  // ניסיון חוזר לתשובות שהאתר לא קיבל (שבת, תקלה). כפילות לא מזיקה — האתר מסנן לפי Message-ID.
  async scheduled(_event, env) {
    if (env.PREVIEW_MODE === 'true') return;
    const { keys } = await env.PENDING.list({ prefix: 'pending:', limit: RETRY_BATCH });
    for (const { name } of keys) {
      const payload = await env.PENDING.get(name, 'json');
      if (!payload) continue;
      const { result, status } = await deliver(payload, env);
      if (result === 'ok') {
        await env.PENDING.delete(name);
      } else if (result === 'permanent') {
        // המייל המקורי כבר אינו זמין להעברה; נשאר ב-KV עד התפוגה לבדיקה ידנית
        console.error(`Retry of ${name} rejected by site (HTTP ${status}); kept as failed:`);
        await env.PENDING.put(name.replace(/^pending:/, 'failed:'), JSON.stringify(payload), { expirationTtl: PENDING_TTL_SECONDS });
        await env.PENDING.delete(name);
      } else {
        break; // האתר עדיין לא זמין — אין טעם להמשיך בריצה הזו
      }
    }
  },
};

export default worker;
