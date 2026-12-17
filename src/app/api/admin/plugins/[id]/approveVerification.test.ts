// @vitest-environment node
// אישור עדכון ממתין של תוסף מאומת: הקובץ החדש מאומת רק אם המנהל סימן "לאמת גם את הגרסה החדשה".
// והשהיה, החזרה, אישור וביטול אישור — מעלים את ה-iat של אסימוני האמון (יציאה מבדיקת העדכונים וחזרה אליה).
import { beforeEach, describe, expect, it, vi } from "vitest";

const SHA_OLD = "a".repeat(64);
const SHA_NEW = "c".repeat(64);
const T0 = new Date("2026-12-01T00:00:00Z");

const m = vi.hoisted(() => ({ findById: vi.fn(), archive: vi.fn() }));

vi.mock("next-auth", () => ({ getServerSession: vi.fn().mockResolvedValue({ user: { id: "admin-1", role: "admin_plugins" } }) }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ default: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/models/Plugin", () => ({ default: { findById: m.findById } }));
vi.mock("@/models/PluginCategory", () => ({ default: { updateMany: vi.fn() } }));
vi.mock("@/models/StoreSettings", () => ({ default: { updateOne: vi.fn() } }));
vi.mock("@/models/ServicePluginReview", () => ({ default: {} }));
vi.mock("@/lib/servicePlugins/storage", () => ({ deleteReviewFiles: vi.fn() }));
vi.mock("@/lib/pluginSearchIndex", () => ({ invalidatePluginSearchIndex: vi.fn() }));
vi.mock("@/lib/cacheTags", () => ({ CACHE_TAGS: { PLUGINS_PUBLIC: "plugins" }, revalidateNow: vi.fn() }));
vi.mock("@/lib/emailService", () => ({ sendPluginApprovalNotification: vi.fn() }));
vi.mock("@/lib/pluginVersions", () => ({ archiveCurrentVersion: m.archive }));
vi.mock("@/lib/pluginStorage", () => ({
  deletePendingPluginDir: vi.fn().mockResolvedValue(undefined),
  deletePluginDir: vi.fn(),
  ensurePluginDir: vi.fn().mockResolvedValue("/storage/p"),
  getPendingPluginDir: vi.fn().mockReturnValue("/storage/pending/p"),
  removePluginAsset: vi.fn(),
  clearImageOptCache: vi.fn(),
  promotePendingPluginImage: vi.fn(),
  pluginFileSha256: vi.fn(() => SHA_NEW),
}));
vi.mock("fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("fs")>();
  return {
    ...actual,
    promises: { ...actual.promises, rm: vi.fn(), rename: vi.fn(), readFile: vi.fn().mockResolvedValue(Buffer.from("new")) },
  };
});

import { PATCH } from "./route";

const ID = "0123456789abcdef01234567";
const context = { params: Promise.resolve({ id: ID }) };
let plugin: Record<string, unknown>;

const approve = (extra: Record<string, unknown> = {}) =>
  PATCH({ json: async () => ({ action: "approve", ...extra }) } as Request, context);

beforeEach(() => {
  vi.clearAllMocks();
  plugin = {
    _id: { toString: () => ID },
    name: "מילון", version: "1.0.0", status: "stable", isApproved: true, hasService: false,
    pluginFileSha256: SHA_OLD, pluginFileExt: ".otzplugin", versions: [],
    verifiedArtifacts: [{ version: "1.0.0", sha256: SHA_OLD }], isVerified: true, aiTorahContent: false,
    trustMarksUpdatedAt: T0,
    pendingUpdate: {
      name: "מילון", version: "1.1.0", status: "stable", author: "מפתח", compatibleWith: "0.9.97",
      pluginFileName: "dict.otzplugin", pluginFileExt: ".otzplugin", pluginFileSize: 3,
      assetSources: { pluginFile: "pending", image: "current", screenshots: "current" },
    },
    save: vi.fn().mockResolvedValue(undefined),
  };
  m.findById.mockImplementation(() => ({ populate: async () => plugin }));
});

describe("אישור עדכון של תוסף מאומת", () => {
  it("בלי הסימון: הקובץ החדש אינו מאומת, iat עולה, והגרסה הקודמת נשארת מאומתת", async () => {
    const res = await approve();
    expect(res.status).toBe(200);
    expect(plugin.pluginFileSha256).toBe(SHA_NEW);
    expect(plugin.isVerified).toBe(false);
    expect(plugin.verifiedArtifacts).toEqual([{ version: "1.0.0", sha256: SHA_OLD }]);
    expect((plugin.trustMarksUpdatedAt as Date).getTime()).toBeGreaterThan(T0.getTime());
    // שמירה מותנית ב-iat שעליו חושב השינוי
    expect((plugin.$where as Record<string, unknown>).trustMarksUpdatedAt).toBe(T0);
    expect(plugin.save).toHaveBeenCalled();
  });

  it("עם verifyNewVersion: גם הקובץ החדש מאומת, ונרשם מי ומתי", async () => {
    await approve({ verifyNewVersion: true });
    expect(plugin.isVerified).toBe(true);
    expect(plugin.verifiedArtifacts).toEqual([
      { version: "1.0.0", sha256: SHA_OLD },
      { version: "1.1.0", sha256: SHA_NEW, verifiedAt: expect.any(Date), verifiedBy: "admin-1" },
    ]);
    expect(plugin.verifiedBy).toBe("admin-1");
    expect((plugin.trustMarksUpdatedAt as Date).getTime()).toBeGreaterThan(T0.getTime());
  });

  it("verifyNewVersion על תוסף שלא היה מאומת — אין השפעה", async () => {
    Object.assign(plugin, { verifiedArtifacts: [], isVerified: false });
    await approve({ verifyNewVersion: true });
    expect(plugin.isVerified).toBe(false);
    expect(plugin.verifiedArtifacts).toEqual([]);
    expect(plugin.trustMarksUpdatedAt).toBe(T0);
  });
});

describe("נראות בבדיקת העדכונים בפעולות המנהל — iat עולה ממש", () => {
  const later = (value: unknown) => (value as Date).getTime();

  beforeEach(() => {
    Object.assign(plugin, { pendingUpdate: null, approve: vi.fn().mockResolvedValue(undefined), isSuspended: false, isHidden: false });
  });

  it("השהיה ואז החזרה: כל אחת מעלה את ה-iat, והשמירה מותנית בקודם", async () => {
    expect((await approve({ action: "suspend" })).status).toBe(200);
    expect((plugin.$where as Record<string, unknown>).trustMarksUpdatedAt).toBe(T0);
    const afterSuspend = plugin.trustMarksUpdatedAt;
    expect(later(afterSuspend)).toBeGreaterThan(T0.getTime());
    expect((await approve({ action: "resume" })).status).toBe(200);
    expect(later(plugin.trustMarksUpdatedAt)).toBeGreaterThan(later(afterSuspend));
  });

  it("ביטול אישור ואז אישור מחדש: כל אחד מעלה את ה-iat", async () => {
    expect((await approve({ action: "unapprove" })).status).toBe(200);
    expect(plugin.isApproved).toBe(false);
    const afterUnapprove = plugin.trustMarksUpdatedAt;
    expect(later(afterUnapprove)).toBeGreaterThan(T0.getTime());
    expect((await approve()).status).toBe(200);
    expect(plugin.approve).toHaveBeenCalled();
    expect(later(plugin.trustMarksUpdatedAt)).toBeGreaterThan(later(afterUnapprove));
  });

  it("ביטול אישור של תוסף מושהה (ממילא לא בחנות) — ה-iat לא זז", async () => {
    plugin.isSuspended = true;
    await approve({ action: "unapprove" });
    expect(plugin.trustMarksUpdatedAt).toBe(T0);
  });
});
