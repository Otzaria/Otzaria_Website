// @vitest-environment node
// GET /api/plugins — מדורי החנות (?section=) והסימנים בכל תוסף.
import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ find: vi.fn(), docs: [] as Record<string, unknown>[] }));

vi.mock("@/lib/db", () => ({ default: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/models/StoreSettings", () => ({ getStoreSettings: vi.fn().mockResolvedValue({ featuredPluginIds: [] }) }));
vi.mock("@/lib/pluginStore", () => ({ PUBLIC_PLUGIN_FILTER: { isApproved: true }, getListedPluginFilter: async () => ({ isApproved: true }) }));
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

  it("appVersion מסנן את המדור לפי הארכיון התואם, לפני בניית התשובה", async () => {
    const oldSha = "b".repeat(64);
    m.docs = [doc("a", {
      version: "2.0.0", compatibleWith: "1.0.0", isVerified: true,
      pluginFileSha256: "a".repeat(64),
      verifiedArtifacts: [{ version: "2.0.0", sha256: "a".repeat(64) }],
      versions: [{ version: "1.0.0", compatibleWith: "0.9.90", pluginFileSha256: oldSha }],
    }), doc("b", {
      version: "2.0.0", compatibleWith: "1.0.0", isVerified: false,
      verifiedArtifacts: [{ version: "1.0.0", sha256: oldSha }],
      versions: [{ version: "1.0.0", compatibleWith: "0.9.90", pluginFileSha256: oldSha }],
    })];
    const verified = await (await get("?section=verified&appVersion=0.9.95")).json();
    expect(verified.map((p: { id: string }) => p.id)).toEqual(["b"]);
    expect(verified[0]).toMatchObject({ version: "1.0.0", isVerified: true, sha256: oldSha });
    expect(m.find.mock.calls[0][0]).not.toHaveProperty("isVerified");
    const independent = await (await get("?section=independent&appVersion=0.9.95")).json();
    expect(independent.map((p: { id: string }) => p.id)).toEqual(["a"]);
    expect(independent[0].isVerified).toBe(false);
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

  it("trustToken של התוצר הנוכחי: null בלי מפתח חתימה, pluginUid או טביעה; מאומת רק כשהקובץ הנוכחי אומת", async () => {
    const sha = "a".repeat(64);
    m.docs = [
      doc("a", { pluginUid: "org.a", pluginFileSha256: sha, isVerified: true, verifiedArtifacts: [{ version: "1.0.0", sha256: sha }] }),
      doc("b"),
      doc("c", { pluginUid: "org.c", pluginFileSha256: "c".repeat(64), verifiedArtifacts: [{ version: "1.0.0", sha256: sha }] }),
    ];
    expect((await (await get()).json()).map((p: { trustToken: unknown }) => p.trustToken)).toEqual([null, null, null]);
    vi.stubEnv("PLUGIN_TRUST_SIGNING_KEY", "AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=");
    try {
      const [a, b, c] = await (await get()).json();
      const decode = (token: string) => JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString());
      expect(decode(a.trustToken)).toEqual({ v: 2, uid: "org.a", version: "1.0.0", sha256: sha, isVerified: true, aiTorahContent: false, iat: 1767225600 });
      expect(b.trustToken).toBeNull();
      // אותה גרסה, קובץ אחר — לא מאומת
      expect(decode(c.trustToken).isVerified).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
