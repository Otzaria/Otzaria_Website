// @vitest-environment node
// אימות "הרחבה לאוצריא" וסימון התוכן התורני מבינה מלאכותית — רק מנהלי תוספים.
import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  session: vi.fn(),
  findOneAndUpdate: vi.fn(),
  findById: vi.fn(),
  revalidateTag: vi.fn(),
  invalidateIndex: vi.fn(),
}));

vi.mock("next-auth", () => ({ getServerSession: m.session }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ default: vi.fn().mockResolvedValue(undefined) }));
vi.mock("next/cache", () => ({ revalidateTag: m.revalidateTag }));
vi.mock("@/lib/pluginSearchIndex", () => ({ invalidatePluginSearchIndex: m.invalidateIndex }));
vi.mock("@/models/Plugin", () => ({ default: { findOneAndUpdate: m.findOneAndUpdate, findById: m.findById } }));

import { CACHE_TAGS } from "@/lib/cacheTags";
import { PUT } from "./route";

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
  m.findById.mockReturnValue({ select: () => ({ lean: async () => doc }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockCurrent({ isVerified: false, aiTorahContent: false });
  m.session.mockResolvedValue({ user: { id: "admin-1", role: "admin_plugins" } });
});

describe("PUT /api/admin/plugins/[id]/verification", () => {
  it("401 בלי התחברות, ובלי כתיבה", async () => {
    m.session.mockResolvedValue(null);
    expect((await put({ isVerified: true })).status).toBe(401);
    expect(m.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("403 למשתמש רגיל (גם מעלה התוסף) ולמנהל ספרים", async () => {
    for (const role of ["user", "admin_books"]) {
      m.session.mockResolvedValue({ user: { id: "u1", role } });
      expect((await put({ isVerified: true })).status).toBe(403);
    }
    expect(m.findOneAndUpdate).not.toHaveBeenCalled();
    expect(m.revalidateTag).not.toHaveBeenCalled();
  });

  it("מנהל תוספים מאמת: נרשמים מתי ומי, והחנות מתרעננת מיד", async () => {
    mockUpdated({ _id: ID, name: "מילון", isVerified: true, verifiedAt: new Date("2026-12-17T10:00:00Z"), verifiedBy: { _id: "admin-1", name: "מנהל" }, aiTorahContent: false });
    const res = await put({ isVerified: true });
    expect(res.status).toBe(200);
    const [filter, update] = m.findOneAndUpdate.mock.calls[0];
    expect(filter).toEqual({ _id: ID });
    expect(update.$set).toMatchObject({ isVerified: true, verifiedBy: "admin-1" });
    expect(update.$set.verifiedAt).toBeInstanceOf(Date);
    // הסימן השתנה — ה-iat של אסימון האמון מתעדכן
    expect(update.$set.trustMarksUpdatedAt).toBeInstanceOf(Date);
    const body = await res.json();
    expect(body).toMatchObject({ success: true, isVerified: true, aiTorahContent: false, verifiedBy: { _id: "admin-1", name: "מנהל" } });
    expect(m.revalidateTag).toHaveBeenCalledWith(CACHE_TAGS.PLUGINS_PUBLIC, { expire: 0 });
    expect(m.invalidateIndex).toHaveBeenCalled();
  });

  it("ביטול אימות ותיקון ההצהרה — רק השדות שנשלחו", async () => {
    mockUpdated({ _id: ID, name: "מילון", isVerified: false, verifiedAt: null, verifiedBy: null, aiTorahContent: true, aiTorahContentSetByAdmin: true });
    mockCurrent({ isVerified: true, aiTorahContent: false });
    await put({ isVerified: false, aiTorahContent: true });
    expect(m.findOneAndUpdate.mock.calls[0][1].$set).toEqual({
      isVerified: false, verifiedAt: null, verifiedBy: null, aiTorahContent: true, aiTorahContentSetByAdmin: true, trustMarksUpdatedAt: expect.any(Date),
    });

    // אותו ערך — בלי עדכון trustMarksUpdatedAt (האסימון נשאר זהה)
    m.findOneAndUpdate.mockClear();
    await put({ aiTorahContent: false });
    expect(m.findOneAndUpdate.mock.calls[0][1].$set).toEqual({ aiTorahContent: false, aiTorahContentSetByAdmin: true });
  });

  it("400 לגוף לא תקין, 404 למזהה לא תקין או לתוסף שאינו קיים", async () => {
    expect((await put({ isVerified: "yes" })).status).toBe(400);
    expect((await put({})).status).toBe(400);
    expect((await put({ isVerified: true }, "not-an-id")).status).toBe(404);
    mockCurrent(null);
    expect((await put({ isVerified: true })).status).toBe(404);
    expect(m.findOneAndUpdate).not.toHaveBeenCalled();
    expect(m.revalidateTag).not.toHaveBeenCalled();
  });
});
