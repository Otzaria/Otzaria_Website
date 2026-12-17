// @vitest-environment node
// GET /api/plugins/updates — כל רשומה (גם hasUpdate:false) נושאת isVerified ו-aiTorahContent.
import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ find: vi.fn(), selects: [] as string[] }));

vi.mock("@/lib/db", () => ({ default: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: () => true }));
vi.mock("@/lib/pluginStore", () => ({ PUBLIC_PLUGIN_FILTER: { isApproved: true } }));
vi.mock("@/models/Plugin", () => ({ default: { find: m.find } }));

import { GET } from "./route";

const docs = [
  {
    _id: { toString: () => "a" }, pluginUid: "org.a", version: "2.0.0", status: "stable", compatibleWith: "0.9.90",
    pluginFileExt: ".otzplugin", updatedAt: new Date("2026-01-01T00:00:00Z"), versions: [], isVerified: true,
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
});
