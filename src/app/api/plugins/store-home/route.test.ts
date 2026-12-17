// @vitest-environment node
// GET /api/plugins/store-home?section= — דף הבית של מדור אחד: נבחרים, שורות ומונים.
import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ pluginFind: vi.fn(), countDocuments: vi.fn(), categoryFind: vi.fn() }));

vi.mock("@/lib/db", () => ({ default: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/models/StoreSettings", () => ({
  getStoreSettings: vi.fn().mockResolvedValue({ featuredPluginIds: ["v1", "i1"], homeTitle: "", homeSubtitle: "" }),
}));
vi.mock("@/models/Plugin", () => ({ default: { find: m.pluginFind, countDocuments: m.countDocuments } }));
vi.mock("@/models/PluginCategory", () => ({ default: { find: m.categoryFind } }));

import { GET } from "./route";

const doc = (id: string, over: Record<string, unknown> = {}) => ({
  _id: { toString: () => id },
  name: id, slug: id, version: "1.0.0", status: "stable", compatibleWith: "0.9.90", pluginFileExt: ".otzplugin",
  createdAt: new Date("2026-01-01T00:00:00Z"), updatedAt: new Date("2026-01-01T00:00:00Z"),
  ...over,
});
const docs = [doc("v1", { isVerified: true }), doc("v2", { isVerified: true }), doc("i1", { aiTorahContent: true }), doc("i2")];

beforeEach(() => {
  vi.clearAllMocks();
  m.pluginFind.mockImplementation(() => ({ select: () => ({ lean: async () => docs }) }));
  m.countDocuments.mockResolvedValue(7);
  m.categoryFind.mockImplementation(() => ({
    sort: () => ({ lean: async () => [{ _id: { toString: () => "c1" }, slug: "tools", name: "כלים", showOnHome: true, sortMode: "manual", pluginIds: ["v2", "i2", "i1"] }] }),
  }));
});

const get = (query = "") => GET(new Request(`https://otzaria.org/api/plugins/store-home${query}`));
const ids = (list: { id: string }[]) => list.map((p) => p.id);

describe("GET /api/plugins/store-home — section", () => {
  it("בלי section: הכול, כמו קודם", async () => {
    const body = await (await get()).json();
    expect(ids(body.featured)).toEqual(["v1", "i1"]);
    expect(ids(body.categories[0].plugins)).toEqual(["v2", "i2", "i1"]);
    expect(m.countDocuments.mock.calls[0][0]).not.toHaveProperty("isVerified");
  });

  it("section=verified: רק המאומתים, גם במונים", async () => {
    const body = await (await get("?section=verified")).json();
    expect(ids(body.featured)).toEqual(["v1"]);
    expect(ids(body.categories[0].plugins)).toEqual(["v2"]);
    expect(body.categories[0].pluginCount).toBe(1);
    expect(m.countDocuments.mock.calls[0][0]).toMatchObject({ isVerified: true });
    expect(body.featured[0]).toMatchObject({ isVerified: true, aiTorahContent: false });
  });

  it("section=independent: כל מי שלא אומת", async () => {
    const body = await (await get("?section=independent")).json();
    expect(ids(body.featured)).toEqual(["i1"]);
    expect(ids(body.categories[0].plugins)).toEqual(["i2", "i1"]);
    expect(m.countDocuments.mock.calls[0][0]).toMatchObject({ isVerified: { $ne: true } });
  });

  it("section לא מוכר — 400", async () => {
    expect((await get("?section=x")).status).toBe(400);
  });
});
