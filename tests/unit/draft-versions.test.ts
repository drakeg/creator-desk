import { afterEach, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DraftVersions } from "../../src/main/storage/draft-versions";
import { checkDatabase, Store } from "../../src/main/storage/store";
import { thumbnailFile } from "../../src/main/thumbnails";
import { thumbnailIssues } from "../../src/shared/thumbnails";

const stores: Store[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) { store.close(); rmSync(store.root, { recursive: true, force: true }); }
});
const channelId = "UC1234567890123456789012";
const request = { videoId: "abcdefghijk", channelId };
const draft = { title: "Title", description: "Line one\nLine two", tags: "one, two" };
function setup() {
  const store = new Store(mkdtempSync(join(tmpdir(), "versions-")));
  stores.push(store);
  const workspace = store.create({ name: "One" }).id;
  return { store, workspace, versions: new DraftVersions(store) };
}
it("keeps named versions per video, channel and workspace", () => {
  const { store, workspace, versions } = setup();
  const [saved] = versions.save({ ...request, name: " Short ", draft });
  expect(saved).toMatchObject({ name: "Short", draft, channelId });
  expect(() => versions.save({ ...request, name: "SHORT", draft })).toThrow("already has a version");
  expect(versions.list({ ...request, videoId: "lmnopqrstuv" })).toEqual([]);
  expect(versions.list({ ...request, channelId: "UC" + "b".repeat(22) })).toEqual([]);
  checkDatabase(store.db);
  store.create({ name: "Two" });
  expect(versions.list(request)).toEqual([]);
  expect(versions.remove({ ...request, id: saved!.id })).toEqual([]);
  store.select({ id: workspace });
  expect(versions.list(request)).toHaveLength(1);
  expect(versions.remove({ ...request, id: saved!.id })).toEqual([]);
});
it("limits count and size so the database can always reopen", () => {
  const { store, versions } = setup();
  for (let i = 0; i < 5; i++) versions.save({ ...request, name: `v${i}`, draft });
  expect(() => versions.save({ ...request, name: "v5", draft })).toThrow("5 saved versions");
  expect(() => versions.save({ ...request, videoId: "lmnopqrstuv", name: "big", draft: { ...draft, description: "\n".repeat(5000) } }))
    .toThrow("too large");
  store.close();
  store.open();
  expect(versions.list(request)).toHaveLength(5);
  store.db.prepare("UPDATE settings SET value='{}' WHERE key LIKE 'draft-version:%'").run();
  expect(() => checkDatabase(store.db)).toThrow("draft version");
});
it("reads images by content and reports measurable thumbnail problems", () => {
  expect(thumbnailFile("a.jpg", Buffer.from([0xff, 0xd8, 0xff, 1])).dataUrl).toMatch(/^data:image\/jpeg;base64,/);
  expect(thumbnailFile("a.jpg", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])).dataUrl).toMatch(/^data:image\/png/);
  expect(() => thumbnailFile("page.png", Buffer.from("<svg onload=alert(1)>"))).toThrow("not a JPG or PNG");
  expect(thumbnailIssues({ width: 1280, height: 720, bytes: 1000 })).toEqual([]);
  expect(thumbnailIssues({ width: 600, height: 600, bytes: 3_000_000 })).toHaveLength(3);
  expect(thumbnailIssues({ width: 1000, height: 563, bytes: 1000 })).toEqual([expect.stringContaining("recommends")]);
});
