// @vitest-environment node
// GET /api/plugins/updates — כל רשומה (גם hasUpdate:false) נושאת isVerified, aiTorahContent ואסימון
// האמון של הגרסה המותקנת; עדכון — גם targetTrustToken של הגרסה המוצעת.
import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ find: vi.fn(), selects: [] as string[] }));

vi.mock("@/lib/db", () => ({ default: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: () => true }));
vi.mock("@/lib/pluginStore", () => ({ PUBLIC_PLUGIN_FILTER: { isApproved: true } }));
vi.mock("@/models/Plugin", () => ({ default: { find: m.find } }));

import { GET } from "./route";

const SHA_OLD = "a".repeat(64);
const SHA_NEW = "b".repeat(64);
const IAT = 1797500000;
const docs = [
  {
    _id: { toString: () => "a" }, pluginUid: "org.a", version: "2.0.0", status: "stable", compatibleWith: "0.9.90",
    pluginFileExt: ".otzplugin", pluginFileSha256: SHA_NEW, updatedAt: new Date("2026-01-01T00:00:00Z"),
    versions: [{ version: "1.0.0", pluginFileSha256: SHA_OLD, compatibleWith: "0.9.90", status: "stable" }],
    verifiedArtifacts: [{ version: "1.0.0", sha256: SHA_OLD }, { version: "2.0.0", sha256: SHA_NEW }],
    isVerified: true, trustMarksUpdatedAt: new Date(IAT * 1000),
  },
  {
    _id: { toString: () => "b" }, pluginUid: "org.b", version: "1.0.0", status: "stable", compatibleWith: "0.9.90",
    pluginFileExt: ".otzplugin", updatedAt: new Date("2026-01-01T00:00:00Z"), versions: [], aiTorahContent: true,
  },
];

beforeEach(() => {
  m.selects = [];
  m.find.mockReset();
  m.find.mockImplementation(() => {
    const query = {
      select: (fields: string) => { m.selects.push(fields); return query; },
      lean: () => query,
      then: (resolve: (v: unknown) => void) => resolve(docs),
    };
    return query;
  });
});

describe("GET /api/plugins/updates — סימני המדור", () => {
  it("שולף את השדות ומצרף אותם לכל רשומה", async () => {
    const res = await GET(new Request("https://otzaria.org/api/plugins/updates?appVersion=0.9.97&plugins=org.a@1.0.0,org.b@1.0.0"));
    expect(res.status).toBe(200);
    expect(m.selects.join(" ")).toMatch(/isVerified/);
    expect(m.selects.join(" ")).toMatch(/aiTorahContent/);
    const { updates } = await res.json();
    expect(updates.map((u: Record<string, unknown>) => [u.uid, u.hasUpdate, u.isVerified, u.aiTorahContent])).toEqual([
      ["org.a", true, true, false],
      ["org.b", false, false, true],
    ]);
    // בלי PLUGIN_TRUST_SIGNING_KEY בסביבת הבדיקה — השדה קיים וערכו null
    expect(updates.map((u: Record<string, unknown>) => u.trustToken)).toEqual([null, null]);
  });

  it("עם מפתח חתימה: trustToken של הגרסה המותקנת (גם ישנה), targetTrustToken של היעד, אותו iat", async () => {
    process.env.PLUGIN_TRUST_SIGNING_KEY = "AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=";
    try {
      const res = await GET(new Request("https://otzaria.org/api/plugins/updates?appVersion=0.9.97&plugins=org.a@1.0.0,org.b@1.0.0"));
      const { updates } = await res.json();
      const decode = (token: string) => JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString("utf8"));
      const [a, b] = updates;
      expect(decode(a.trustToken)).toEqual({ v: 2, uid: "org.a", version: "1.0.0", sha256: SHA_OLD, isVerified: true, aiTorahContent: false, iat: IAT });
      expect(decode(a.targetTrustToken)).toEqual({ v: 2, uid: "org.a", version: "2.0.0", sha256: SHA_NEW, isVerified: true, aiTorahContent: false, iat: IAT });
      // ל-org.b אין טביעת SHA-256 — אין אסימון; ובלי עדכון אין targetTrustToken
      expect(b.trustToken).toBeNull();
      expect("targetTrustToken" in b).toBe(false);
      // גרסה מותקנת שאינה בחנות — אין אסימון
      const unknown = await (await GET(new Request("https://otzaria.org/api/plugins/updates?appVersion=0.9.97&plugins=org.a@1.5.0"))).json();
      expect(unknown.updates[0].trustToken).toBeNull();
      expect(decode(unknown.updates[0].targetTrustToken).version).toBe("2.0.0");
      expect(res.headers.get("Cache-Control")).toBe("public, max-age=20, stale-while-revalidate=60");
    } finally {
      delete process.env.PLUGIN_TRUST_SIGNING_KEY;
    }
  });
});
