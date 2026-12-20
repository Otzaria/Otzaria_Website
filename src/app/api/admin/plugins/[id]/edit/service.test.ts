// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ session: vi.fn(), find: vi.fn(), validate: vi.fn(), saveFile: vi.fn(), archive: vi.fn(), manifest: vi.fn(), mail: vi.fn() }));
vi.mock("next-auth", () => ({ getServerSession: m.session }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ default: vi.fn() }));
vi.mock("@/models/Plugin", () => ({ default: { findById: m.find } }));
vi.mock("@/lib/pluginManifest", async () => ({ readManifestFromPlugin: m.manifest, ...(await import("@/lib/semverCompare.js")) }));
vi.mock("@/lib/pluginValidation", () => ({ validatePluginArchive: m.validate, OTZARIA_DESIGN_TAG: "מראה תואם לאוצריא" }));
vi.mock("@/lib/pluginSearchIndex", () => ({ invalidatePluginSearchIndex: vi.fn() }));
vi.mock("@/lib/cacheTags", () => ({ CACHE_TAGS: { PLUGINS_PUBLIC: "plugins" }, revalidateNow: vi.fn() }));
vi.mock("@/lib/emailService", () => ({ sendPluginUploadNotification: m.mail }));
vi.mock("@/lib/systemMessages", () => ({ sendPluginReportNoticeIfNeeded: vi.fn() }));
vi.mock("@/lib/pluginVersions", () => ({ archiveCurrentVersion: m.archive }));
vi.mock("@/lib/pluginStorage", () => ({
  MAX_PLUGIN_BYTES: 1, MAX_IMAGE_BYTES: 1, MAX_SCREENSHOT_BYTES: 1, MAX_SCREENSHOTS: 1,
  PLUGIN_FILE_BASENAME: "plugin", IMAGE_BASENAME: "image", ensurePluginDir: vi.fn(), saveFileFromFormData: m.saveFile,
  readPluginAsset: vi.fn(), deletePendingPluginDir: vi.fn().mockResolvedValue(undefined), getPendingPluginDir: vi.fn(), isAllowedImage: vi.fn(),
  imageExtFromMime: vi.fn(), saveOptimizedImage: vi.fn(), clearImageOptCache: vi.fn(), removePluginAsset: vi.fn(),
  pluginFileSha256: vi.fn(),
}));

import { GET as adminGET, PUT as adminPUT } from "./route";
import { GET as ownerGET, PUT as ownerPUT } from "@/app/api/plugins/[id]/edit/route";

const ID = "0123456789abcdef01234567";
const context = { params: Promise.resolve({ id: ID }) };
let plugin: Record<string, unknown>;
const formData = vi.fn();
const request = () => ({ formData }) as unknown as Request;

beforeEach(() => {
  vi.clearAllMocks();
  plugin = {
    _id: { toString: () => ID }, authorId: { toString: () => "owner" }, hasService: true, isHidden: false,
    name: "שירות", slug: "svc", version: "1.0.0", status: "stable", author: "מפתח", shortDescription: "קצר", description: "תיאור",
    compatibleWith: "0.9.97", updatedAt: new Date("2026-10-01T00:00:00Z"), isApproved: true, save: vi.fn(),
  };
  m.find.mockResolvedValue(plugin);
  m.session.mockResolvedValue({ user: { id: "owner", role: "user" } });
});

afterEach(() => vi.unstubAllEnvs());

function editRequest(file?: File) {
  const form = new FormData();
  for (const key of ["name", "shortDescription", "description", "version", "status", "author", "compatibleWith"]) {
    form.set(key, String(plugin[key]));
  }
  form.set("requiresService", "true");
  if (file) form.set("pluginFile", file);
  return new Request("http://localhost/edit", { method: "PUT", body: form });
}

function expectNothingTouched() {
  expect(formData).not.toHaveBeenCalled();
  expect(m.validate).not.toHaveBeenCalled();
  expect(m.saveFile).not.toHaveBeenCalled();
  expect(m.archive).not.toHaveBeenCalled();
  expect(plugin.save).not.toHaveBeenCalled();
}

describe("edit routes for a service plugin", () => {
  it("owner PUT gets 409 (not 403) before reading the form", async () => {
    const res = await ownerPUT(request(), context);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "service_plugin_edit_blocked", serviceUrl: `/plugins/${ID}/service` });
    expectNothingTouched();
  });

  it("admin PUT is blocked as well", async () => {
    m.session.mockResolvedValue({ user: { id: "admin", role: "admin" } });
    const res = await adminPUT(request(), context);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/תוסף שירות/);
    expectNothingTouched();
  });

  it("authorization still comes first", async () => {
    m.session.mockResolvedValue({ user: { id: "other", role: "user" } });
    expect((await ownerPUT(request(), context)).status).toBe(403);
    m.session.mockResolvedValue(null);
    expect((await adminPUT(request(), context)).status).toBe(401);
    expectNothingTouched();
  });

  it("GET returns the usual payload plus hasService and editBlocked", async () => {
    const body = await (await ownerGET(request(), context)).json();
    expect(body).toMatchObject({ _id: ID, version: "1.0.0", hasService: true, editBlocked: true });
  });

  it("GET exposes serviceEnabled from the env flag, so the form knows whether to offer the conversion", async () => {
    plugin.hasService = false;
    vi.stubEnv("SERVICE_PLUGINS_ENABLED", "true");
    expect((await (await ownerGET(request(), context)).json()).serviceEnabled).toBe(true);
    vi.stubEnv("SERVICE_PLUGINS_ENABLED", "");
    expect((await (await ownerGET(request(), context)).json()).serviceEnabled).toBe(false);
  });

  it.each([true, false])("converts an approved=%s legacy plugin, keeps its approval and redirects to a usable service submission", async (approved) => {
    Object.assign(plugin, { hasService: false, isApproved: approved, pluginUid: null });
    vi.stubEnv("SERVICE_PLUGINS_ENABLED", "true");
    m.manifest.mockResolvedValue({ id: "org.legacy.plugin" });
    const response = await ownerPUT(editRequest(), context);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      plugin: { hasService: true, isApproved: approved }, pendingApproval: false, serviceSubmissionUrl: `/plugins/${ID}/service`,
    });
    expect(plugin).toMatchObject({ pluginUid: "org.legacy.plugin", hasService: true, isApproved: approved });
    if (approved) expect(plugin.serviceState).toMatchObject({ lastRegularVersion: "1.0.0" });
    expect(plugin.save).toHaveBeenCalledOnce();
    expect(m.mail).not.toHaveBeenCalled();
    expect((await ownerPUT(request(), context)).status).toBe(409);
  });

  it("rejects a plugin file uploaded together with the conversion, without touching anything", async () => {
    Object.assign(plugin, { hasService: false, pluginUid: "org.plugin" });
    vi.stubEnv("SERVICE_PLUGINS_ENABLED", "true");
    const response = await ownerPUT(editRequest(new File(["x"], "new.otzplugin")), context);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/דף השירות/);
    expect(m.validate).not.toHaveBeenCalled();
    expect(m.saveFile).not.toHaveBeenCalled();
    expect(m.archive).not.toHaveBeenCalled();
    expect(plugin).toMatchObject({ hasService: false, version: "1.0.0", isApproved: true });
    expect(plugin.save).not.toHaveBeenCalled();
  });

  it("a hidden plugin is 404 for both GET and PUT, so the conversion box is never offered for it", async () => {
    Object.assign(plugin, { hasService: false, isHidden: true });
    vi.stubEnv("SERVICE_PLUGINS_ENABLED", "true");
    m.session.mockResolvedValue({ user: { id: "admin", role: "admin" } });
    expect((await adminGET(request(), context)).status).toBe(404);
    expect((await adminPUT(editRequest(), context)).status).toBe(404);
  });

  it("a save that loses the race (conversion happened meanwhile) answers 409 and the $where guards the conversion", async () => {
    Object.assign(plugin, { hasService: false, pluginUid: "org.plugin" });
    vi.stubEnv("SERVICE_PLUGINS_ENABLED", "true");
    (plugin.save as ReturnType<typeof vi.fn>).mockRejectedValue(Object.assign(new Error("gone"), { name: "DocumentNotFoundError" }));
    const response = await ownerPUT(editRequest(), context);
    expect(response.status).toBe(409);
    expect(plugin.$where).toMatchObject({ hasService: { $ne: true }, isHidden: { $ne: true }, isSuspended: { $ne: true } });
  });

  it.each([
    { flag: "", suspended: false, author: "owner" },
    { flag: "true", suspended: true, author: "owner" },
    { flag: "true", suspended: false, author: null },
  ])("hides and rejects an unavailable conversion before writing assets (%o)", async ({ flag, suspended, author }) => {
    Object.assign(plugin, { hasService: false, isSuspended: suspended, authorId: author });
    m.session.mockResolvedValue({ user: { id: "admin", role: "admin" } });
    vi.stubEnv("SERVICE_PLUGINS_ENABLED", flag);
    expect((await (await adminGET(request(), context)).json()).serviceEnabled).toBe(false);
    expect((await adminPUT(editRequest(), context)).status).toBe(409);
    expect(plugin.hasService).toBe(false);
    expect(plugin.save).not.toHaveBeenCalled();
    expect(m.saveFile).not.toHaveBeenCalled();
  });

  it("converting an approved plugin keeps it listed, so trustMarksUpdatedAt does not change", async () => {
    const t0 = new Date("2026-12-01T00:00:00Z");
    Object.assign(plugin, { hasService: false, pluginUid: "org.plugin", trustMarksUpdatedAt: t0 });
    vi.stubEnv("SERVICE_PLUGINS_ENABLED", "true");
    (plugin.save as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    expect((await ownerPUT(editRequest(), context)).status).toBe(200);
    expect(plugin.isApproved).toBe(true);
    expect(plugin.hasService).toBe(true);
    expect((plugin.trustMarksUpdatedAt as Date).getTime()).toBe(t0.getTime());
    expect(plugin.$where).toMatchObject({ trustMarksUpdatedAt: t0 });
  });

  it("keeps the regular plugin available when its original manifest cannot identify it", async () => {
    Object.assign(plugin, { hasService: false, pluginUid: null });
    m.manifest.mockResolvedValue({});
    vi.stubEnv("SERVICE_PLUGINS_ENABLED", "true");
    expect((await ownerPUT(editRequest(), context)).status).toBe(503);
    expect(plugin.isApproved).toBe(true);
    expect(plugin.hasService).toBe(false);
    expect(plugin.save).not.toHaveBeenCalled();
  });

  it("GET for a regular plugin has no editBlocked flag", async () => {
    plugin.hasService = false;
    m.session.mockResolvedValue({ user: { id: "admin", role: "admin" } });
    const body = await (await adminGET(request(), context)).json();
    expect(body.hasService).toBe(false);
    expect(body).not.toHaveProperty("editBlocked");
  });
});
