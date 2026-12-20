// @vitest-environment node
// אימות "תוסף מאומת" (התוצר הנוכחי: גרסה + SHA-256) וסימון התוכן התורני מבינה מלאכותית — רק מנהלי תוספים.
import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  session: vi.fn(),
  findOneAndUpdate: vi.fn(),
  findById: vi.fn(),
  revalidateTag: vi.fn(),
  invalidateIndex: vi.fn(),
  ensure: vi.fn(),
}));

vi.mock("next-auth", () => ({ getServerSession: m.session }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ default: vi.fn().mockResolvedValue(undefined) }));
vi.mock("next/cache", () => ({ revalidateTag: m.revalidateTag }));
vi.mock("@/lib/pluginSearchIndex", () => ({ invalidatePluginSearchIndex: m.invalidateIndex }));
vi.mock("@/lib/pluginFileSha256Backfill", () => ({ ensureCurrentFileSha256: m.ensure }));
vi.mock("@/models/Plugin", () => ({ default: { findOneAndUpdate: m.findOneAndUpdate, findById: m.findById } }));

import { CACHE_TAGS } from "@/lib/cacheTags";
import { GET, PUT } from "./route";

const ID = "0123456789abcdef01234567";
const put = (body: unknown, id = ID) =>
  PUT(new Request(`https://otzaria.org/api/admin/plugins/${id}/verification`, { method: "PUT", body: JSON.stringify(body) }), {
    params: Promise.resolve({ id }),
  });

function mockUpdated(doc: Record<string, unknown> | null) {
  const query = { select: () => query, populate: () => query, lean: async () => doc };
  m.findOneAndUpdate.mockReturnValue(query);
}

function mockCurrent(doc: Record<string, unknown> | null) {
  const query = { select: () => query, populate: () => query, lean: async () => doc };
  m.findById.mockReturnValue(query);
}

const SHA = "a".repeat(64);
const SEEN = { expectedVersion: "2.0.0", expectedSha256: SHA };
const T0 = new Date("2026-12-01T00:00:00Z");
const live = (extra: Record<string, unknown> = {}) => ({
  _id: ID, name: "מילון", version: "2.0.0", pluginFileSha256: SHA, verifiedArtifacts: [], isVerified: false,
  aiTorahContent: false, trustMarksUpdatedAt: T0, ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  m.ensure.mockImplementation(async (cur: { pluginFileSha256?: string | null }) => cur.pluginFileSha256 ?? null);
  mockCurrent(live());
  m.session.mockResolvedValue({ user: { id: "admin-1", role: "admin_plugins" } });
});

describe("PUT /api/admin/plugins/[id]/verification", () => {
  it("401 בלי התחברות, ובלי כתיבה", async () => {
    m.session.mockResolvedValue(null);
    expect((await put({ isVerified: true, ...SEEN })).status).toBe(401);
    expect(m.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("403 למשתמש רגיל (גם מעלה התוסף) ולמנהל ספרים", async () => {
    for (const role of ["user", "admin_books"]) {
      m.session.mockResolvedValue({ user: { id: "u1", role } });
      expect((await put({ isVerified: true, ...SEEN })).status).toBe(403);
    }
    expect(m.findOneAndUpdate).not.toHaveBeenCalled();
    expect(m.revalidateTag).not.toHaveBeenCalled();
  });

  it("מנהל תוספים מאמת את התוצר הנוכחי: נרשמים מתי ומי, iat עולה, והחנות מתרעננת מיד", async () => {
    mockUpdated({ _id: ID, name: "מילון", isVerified: true, verifiedAt: new Date("2026-12-17T10:00:00Z"), verifiedBy: { _id: "admin-1", name: "מנהל" }, aiTorahContent: false });
    const res = await put({ isVerified: true, ...SEEN });
    expect(res.status).toBe(200);
    const [filter, update] = m.findOneAndUpdate.mock.calls[0];
    // מותנה בקובץ ובמצב הסימנים שעליהם חושב השינוי
    expect(filter).toEqual({ _id: ID, version: "2.0.0", pluginFileSha256: SHA, trustMarksUpdatedAt: T0 });
    expect(update.$set).toMatchObject({ isVerified: true, verifiedBy: "admin-1" });
    expect(update.$set.verifiedArtifacts).toEqual([{ version: "2.0.0", sha256: SHA, verifiedAt: expect.any(Date), verifiedBy: "admin-1" }]);
    expect(update.$set.trustMarksUpdatedAt.getTime()).toBeGreaterThan(T0.getTime());
    const body = await res.json();
    expect(body).toMatchObject({ success: true, isVerified: true, aiTorahContent: false, verifiedBy: { _id: "admin-1", name: "מנהל" } });
    expect(m.revalidateTag).toHaveBeenCalledWith(CACHE_TAGS.PLUGINS_PUBLIC, { expire: 0 });
    expect(m.invalidateIndex).toHaveBeenCalled();
  });

  it("400 כשחסרים expectedVersion/expectedSha256 באימות — אין אימות עיוור", async () => {
    for (const body of [{ isVerified: true }, { isVerified: true, expectedVersion: "2.0.0" }, { isVerified: true, ...SEEN, expectedSha256: "xyz" }]) {
      expect((await put(body)).status).toBe(400);
    }
    expect(m.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("409 כשהמנהל בדק גרסה או SHA אחרים ממה שבמסד, ובלי כתיבה", async () => {
    for (const body of [{ ...SEEN, expectedSha256: "b".repeat(64) }, { ...SEEN, expectedVersion: "1.9.0" }]) {
      const res = await put({ isVerified: true, ...body });
      expect(res.status).toBe(409);
      expect((await res.json()).error).toMatch(/השתנו/);
    }
    expect(m.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("מסמך ישן בלי SHA: הטביעה מחושבת מהקובץ השמור וההאימות מצליח", async () => {
    mockCurrent(live({ pluginFileSha256: null }));
    m.ensure.mockResolvedValue(SHA);
    mockUpdated({ _id: ID, name: "מילון", isVerified: true, verifiedAt: new Date(), verifiedBy: null, aiTorahContent: false });
    expect((await put({ isVerified: true, ...SEEN })).status).toBe(200);
    expect(m.findOneAndUpdate.mock.calls[0][0]).toMatchObject({ pluginFileSha256: SHA });
  });

  it("GET מחזיר גרסה ו-SHA (ומחשב אם חסר); 403 לא מנהל", async () => {
    mockCurrent(live({ pluginFileSha256: null }));
    m.ensure.mockResolvedValue(SHA);
    const get = (id = ID) => GET(new Request("https://otzaria.org/x"), { params: Promise.resolve({ id }) });
    expect(await (await get()).json()).toEqual({ version: "2.0.0", sha256: SHA });
    m.session.mockResolvedValue({ user: { id: "u", role: "user" } });
    expect((await get()).status).toBe(403);
  });

  it("409 כשלקובץ הנוכחי אין טביעת SHA-256 ואי אפשר לחשב, ובלי כתיבה", async () => {
    mockCurrent(live({ pluginFileSha256: null }));
    const res = await put({ isVerified: true, ...SEEN });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/SHA-256/);
    expect(m.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("409 כשהתוסף השתנה בין הקריאה לכתיבה (קובץ הוחלף או סימנים עודכנו)", async () => {
    mockUpdated(null);
    expect((await put({ isVerified: true, ...SEEN })).status).toBe(409);
    expect(m.revalidateTag).not.toHaveBeenCalled();
  });

  it("ביטול: כל הגרסאות שאומתו יוצאות מהרשימה; תיקון ההצהרה — רק השדות שנשלחו", async () => {
    mockUpdated({ _id: ID, name: "מילון", isVerified: false, verifiedAt: null, verifiedBy: null, aiTorahContent: true });
    mockCurrent(live({
      isVerified: true, verifiedArtifacts: [{ version: "1.0.0", sha256: "b".repeat(64) }, { version: "2.0.0", sha256: SHA }],
    }));
    await put({ isVerified: false, aiTorahContent: true });
    expect(m.findOneAndUpdate.mock.calls[0][1].$set).toEqual({
      verifiedArtifacts: [], isVerified: false, verifiedAt: null, verifiedBy: null, aiTorahContent: true, aiTorahContentSetByAdmin: true,
      trustMarksUpdatedAt: expect.any(Date),
    });

    // גם נעילה באותו ערך מבטלת בקשות עריכה שקראו את המצב הקודם.
    m.findOneAndUpdate.mockClear();
    mockCurrent(live());
    await put({ aiTorahContent: false });
    expect(m.findOneAndUpdate.mock.calls[0][1].$set).toEqual({ aiTorahContentSetByAdmin: true, trustMarksUpdatedAt: expect.any(Date) });
    expect(m.findOneAndUpdate.mock.calls[0][1].$set.trustMarksUpdatedAt.getTime()).toBeGreaterThan(T0.getTime());
  });

  it("אימות חוזר של אותו קובץ — בלי כתיבה ובלי רענון", async () => {
    mockCurrent(live({ isVerified: true, verifiedArtifacts: [{ version: "2.0.0", sha256: SHA }], aiTorahContentSetByAdmin: true }));
    const res = await put({ isVerified: true, ...SEEN });
    expect(res.status).toBe(200);
    expect((await res.json()).isVerified).toBe(true);
    expect(m.findOneAndUpdate).not.toHaveBeenCalled();
    expect(m.revalidateTag).not.toHaveBeenCalled();
  });

  it("400 לגוף לא תקין, 404 למזהה לא תקין או לתוסף שאינו קיים", async () => {
    expect((await put({ isVerified: "yes" })).status).toBe(400);
    expect((await put({})).status).toBe(400);
    expect((await put({ isVerified: true }, "not-an-id")).status).toBe(404);
    mockCurrent(null);
    expect((await put({ isVerified: true, ...SEEN })).status).toBe(404);
    expect(m.findOneAndUpdate).not.toHaveBeenCalled();
    expect(m.revalidateTag).not.toHaveBeenCalled();
  });
});
