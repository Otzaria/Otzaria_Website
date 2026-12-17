// @vitest-environment node
// GET /api/plugins — מדורי החנות (?section=) והסימנים בכל תוסף.
import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ find: vi.fn(), docs: [] as Record<string, unknown>[] }));

vi.mock("@/lib/db", () => ({ default: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/models/StoreSettings", () => ({ getStoreSettings: vi.fn().mockResolvedValue({ featuredPluginIds: [] }) }));
vi.mock("@/lib/pluginStore", () => ({ PUBLIC_PLUGIN_FILTER: { isApproved: true } }));
vi.mock("@/models/Plugin", () => ({ default: { find: m.find } }));

import { GET } from "./route";

const doc = (id: string, over: Record<string, unknown> = {}) => ({
  _id: { toString: () => id },
  name: id,
  slug: id,
  version: "1.0.0",
  status: "stable",
  compatibleWith: "0.9.90",
  pluginFileExt: ".otzplugin",
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
  ...over,
});

beforeEach(() => {
  m.find.mockReset();
  m.find.mockImplementation(() => {
    const cursor = { sort: () => cursor, select: () => cursor, lean: async () => m.docs };
    return cursor;
  });
  m.docs = [doc("a", { isVerified: true, aiTorahContent: true }), doc("b")];
});

const get = (query = "") => GET(new Request(`https://otzaria.org/api/plugins${query}`));

describe("GET /api/plugins — section", () => {
  it("בלי section: כל התוספים, כמו קודם (בלי תנאי על isVerified)", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(m.find.mock.calls[0][0]).toEqual({ isApproved: true });
  });

  it("section=verified / independent מוסיף את תנאי המדור", async () => {
    await get("?section=verified");
    expect(m.find.mock.calls[0][0]).toEqual({ isApproved: true, isVerified: true });
    await get("?section=independent");
    expect(m.find.mock.calls[1][0]).toEqual({ isApproved: true, isVerified: { $ne: true } });
  });

  it("section לא מוכר — 400, בלי שאילתה", async () => {
    expect((await get("?section=all")).status).toBe(400);
    expect(m.find).not.toHaveBeenCalled();
  });

  it("כל תוסף כולל isVerified ו-aiTorahContent בוליאניים, גם מסמך ישן בלי השדות", async () => {
    const body = await (await get()).json();
    expect(body.map((p: { id: string; isVerified: unknown; aiTorahContent: unknown }) => [p.id, p.isVerified, p.aiTorahContent]))
      .toEqual([["a", true, true], ["b", false, false]]);
  });

  it("trustToken בכל תוסף: null בלי מפתח חתימה, אסימון חתום כשהמפתח מוגדר (ובלי pluginUid — null)", async () => {
    m.docs = [doc("a", { pluginUid: "org.a", isVerified: true }), doc("b")];
    expect((await (await get()).json()).map((p: { trustToken: unknown }) => p.trustToken)).toEqual([null, null]);
    vi.stubEnv("PLUGIN_TRUST_SIGNING_KEY", "AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=");
    try {
      const [a, b] = await (await get()).json();
      const payload = JSON.parse(Buffer.from(a.trustToken.split(".")[0], "base64url").toString());
      expect(payload).toEqual({ v: 1, uid: "org.a", isVerified: true, aiTorahContent: false, iat: 1767225600 });
      expect(b.trustToken).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
