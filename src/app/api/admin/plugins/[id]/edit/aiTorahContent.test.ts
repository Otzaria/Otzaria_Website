// @vitest-environment node
// הצהרת התוכן התורני מבינה מלאכותית בעריכה: המפתח משנה את ההצהרה שלו, אבל לא ערך שמנהל קבע.
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ session: vi.fn(), find: vi.fn() }));
vi.mock("next-auth", () => ({ getServerSession: m.session }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ default: vi.fn() }));
vi.mock("@/models/Plugin", () => ({ default: { findById: m.find } }));
vi.mock("@/lib/pluginValidation", () => ({ validatePluginArchive: vi.fn(), OTZARIA_DESIGN_TAG: "מראה תואם לאוצריא" }));
vi.mock("@/lib/pluginSearchIndex", () => ({ invalidatePluginSearchIndex: vi.fn() }));
vi.mock("@/lib/cacheTags", () => ({ CACHE_TAGS: { PLUGINS_PUBLIC: "plugins" }, revalidateNow: vi.fn() }));
vi.mock("@/lib/emailService", () => ({ sendPluginUploadNotification: vi.fn() }));
vi.mock("@/lib/systemMessages", () => ({ sendPluginReportNoticeIfNeeded: vi.fn() }));
vi.mock("@/lib/pluginVersions", () => ({ archiveCurrentVersion: vi.fn() }));
vi.mock("@/lib/pluginStorage", () => ({
  MAX_PLUGIN_BYTES: 1, MAX_IMAGE_BYTES: 1, MAX_SCREENSHOT_BYTES: 1, MAX_SCREENSHOTS: 1,
  PLUGIN_FILE_BASENAME: "plugin", IMAGE_BASENAME: "image", ensurePluginDir: vi.fn(), saveFileFromFormData: vi.fn(),
  readPluginAsset: vi.fn(), deletePendingPluginDir: vi.fn().mockResolvedValue(undefined), getPendingPluginDir: vi.fn(), isAllowedImage: vi.fn(),
  imageExtFromMime: vi.fn(), saveOptimizedImage: vi.fn(), clearImageOptCache: vi.fn(), removePluginAsset: vi.fn(),
  pluginFileSha256: vi.fn(),
}));

import { GET as adminGET, PUT as adminPUT } from "./route";
import { GET as ownerGET, PUT as ownerPUT } from "@/app/api/plugins/[id]/edit/route";

const ID = "0123456789abcdef01234567";
const context = { params: Promise.resolve({ id: ID }) };
let plugin: Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  plugin = {
    _id: { toString: () => ID }, authorId: { toString: () => "owner" }, isHidden: false,
    name: "מילון", slug: "dict", version: "1.0.0", status: "stable", author: "מפתח", shortDescription: "קצר", description: "תיאור",
    compatibleWith: "0.9.97", homepage: "", tags: [], screenshots: [], pluginFileExt: ".otzplugin",
    updatedAt: new Date("2026-10-01T00:00:00Z"), isApproved: true, isVerified: false, aiTorahContent: true,
    aiTorahContentSetByAdmin: false, save: vi.fn().mockResolvedValue(undefined),
  };
  m.find.mockResolvedValue(plugin);
  m.session.mockResolvedValue({ user: { id: "owner", role: "user" } });
});

function editRequest(aiTorahContent: string | null, extra: Record<string, string> = {}) {
  const form = new FormData();
  for (const key of ["name", "shortDescription", "description", "version", "status", "author", "compatibleWith"]) {
    form.set(key, String(plugin[key]));
  }
  if (aiTorahContent !== null) form.set("aiTorahContent", aiTorahContent);
  for (const [key, value] of Object.entries(extra)) form.set(key, value);
  return new Request("http://localhost/edit", { method: "PUT", body: form });
}

describe("aiTorahContent בעריכה", () => {
  it("המפתח משנה את ההצהרה שלו כשמנהל לא קבע אותה", async () => {
    const res = await ownerPUT(editRequest("false"), context);
    expect(res.status).toBe(200);
    expect(plugin.aiTorahContent).toBe(false);
    expect(plugin.aiTorahContentSetByAdmin).toBe(false);
    expect(plugin.isVerified).toBe(false);
    expect(plugin.trustMarksUpdatedAt).toBeInstanceOf(Date);
  });

  it("אותה תשובה — trustMarksUpdatedAt לא משתנה (אסימון האמון נשאר זהה)", async () => {
    plugin.trustMarksUpdatedAt = null;
    await ownerPUT(editRequest("true"), context);
    expect(plugin.trustMarksUpdatedAt).toBeNull();
  });

  it("המפתח אינו יכול לבטל ערך שמנהל קבע; טופס העריכה מקבל אותו נעול", async () => {
    plugin.aiTorahContentSetByAdmin = true;
    expect((await (await ownerGET(new Request("http://localhost/edit"), context)).json()).aiTorahContentLocked).toBe(true);
    const res = await ownerPUT(editRequest("false"), context);
    expect(res.status).toBe(200);
    expect(plugin.aiTorahContent).toBe(true);
    expect(plugin.trustMarksUpdatedAt).toBeUndefined();
    expect(plugin.save).toHaveBeenCalled();
  });

  it("עריכה בלי השדה (ה-Action של הוולידטור) שומרת על הערך", async () => {
    await ownerPUT(editRequest(null), context);
    expect(plugin.aiTorahContent).toBe(true);
  });

  it("מנהל בעריכה משנה בחופשיות, והערך ננעל מפני המפתח", async () => {
    plugin.aiTorahContentSetByAdmin = true;
    m.session.mockResolvedValue({ user: { id: "admin", role: "admin_plugins" } });
    expect((await (await adminGET(new Request("http://localhost/edit"), context)).json()).aiTorahContentLocked).toBe(false);
    const res = await adminPUT(editRequest("false", { homepage: "" }), context);
    expect(res.status).toBe(200);
    expect(plugin.aiTorahContent).toBe(false);
    expect(plugin.aiTorahContentSetByAdmin).toBe(true);
  });

  it("עריכה בלי קובץ חדש שומרת על האימות ועל ה-iat", async () => {
    const sha = "a".repeat(64);
    const t0 = new Date("2026-12-01T00:00:00Z");
    Object.assign(plugin, { pluginFileSha256: sha, verifiedArtifacts: [{ version: "1.0.0", sha256: sha }], isVerified: true, trustMarksUpdatedAt: t0 });
    const res = await ownerPUT(editRequest(null, { description: "תיאור חדש" }), context);
    expect(res.status).toBe(200);
    expect(plugin.isVerified).toBe(true);
    expect(plugin.trustMarksUpdatedAt).toBe(t0);
  });

  it("גרסה חדשה של תוסף מאומת אינה מאומתת: isVerified=false, iat עולה, והשמירה מותנית ב-iat הקודם", async () => {
    const sha = "a".repeat(64);
    const t0 = new Date("2026-12-01T00:00:00Z");
    Object.assign(plugin, { pluginFileSha256: sha, verifiedArtifacts: [{ version: "1.0.0", sha256: sha }], isVerified: true, trustMarksUpdatedAt: t0 });
    m.session.mockResolvedValue({ user: { id: "admin", role: "admin_plugins" } });
    const form = editRequest(null, { homepage: "" });
    const body = await form.formData();
    body.set("version", "1.1.0");
    const res = await adminPUT(new Request("http://localhost/edit", { method: "PUT", body }), context);
    expect(res.status).toBe(200);
    expect(plugin.isVerified).toBe(false);
    expect((plugin.trustMarksUpdatedAt as Date).getTime()).toBeGreaterThan(t0.getTime());
    expect((plugin.$where as Record<string, unknown>).trustMarksUpdatedAt).toBe(t0);
    expect((await res.json()).message).toMatch(/כבר אינו מסומן כמאומת/);
    // הגרסה הקודמת נשארת ברשימה — האסימון שלה עדיין מאומת
    expect(plugin.verifiedArtifacts).toEqual([{ version: "1.0.0", sha256: sha }]);
  });
});
