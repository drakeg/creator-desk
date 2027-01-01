import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import type { DesktopCore } from "../../src/shared/contracts";
const require = createRequire(import.meta.url);
const executablePath =
  process.env.CREATOR_DESK_TEST_EXECUTABLE || (require("electron") as string);
const root = resolve(".");
let app: ElectronApplication;
let page: Page;
let data: string;
const consoleErrors: string[] = [];
async function launch() {
  app = await electron.launch({
    executablePath,
    args: process.env.CREATOR_DESK_TEST_EXECUTABLE ? [] : [root],
    env: { ...process.env, CREATOR_DESK_DATA_DIR: data },
  });
  page = await app.firstWindow();
  page.on("pageerror", (error) => consoleErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  await expect(
    page.getByRole("heading", {
      name: /Make room for your next idea|Channel overview|^Optimize$/u,
    }),
  ).toBeVisible();
}
test.beforeEach(async () => {
  mkdirSync(".cache", { recursive: true });
  data = mkdtempSync(resolve(".cache/e2e-"));
  consoleErrors.length = 0;
  await launch();
});
test.afterEach(async () => {
  if (app) await app.close();
  expect(consoleErrors).toEqual([]);
  rmSync(data, { recursive: true, force: true });
});
async function create(name: string) {
  await page.getByLabel("Channel name", { exact: true }).fill(name);
  await page
    .locator("#main-content")
    .getByRole("button", { name: "Add channel", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Connect your YouTube channel" }),
  ).toBeVisible();
}
test("offline onboarding, settings and workspace selection survive restart", async () => {
  const runtime = await app.evaluate(() => ({
    versions: process.versions,
    platform: process.platform,
    arch: process.arch,
  }));
  writeFileSync("test-results/runtime.json", JSON.stringify(runtime, null, 2));
  await page.screenshot({ path: "test-results/welcome.png" });
  await create("Mad Mallards Adventures");
  await page.getByLabel("Settings", { exact: true }).click();
  await page
    .getByLabel("Channel name", { exact: true })
    .fill("Mad Mallards — Montréal");
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByRole("status")).toContainText("Channel name saved");
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Dark", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Add channel", exact: true }).click();
  const modal = page.getByRole("dialog");
  await modal.getByLabel("Channel name").fill("Second channel");
  await modal.getByRole("button", { name: "Add channel", exact: true }).click();
  await expect(modal).not.toBeVisible();
  await page
    .getByLabel("Current channel")
    .selectOption({ label: "Mad Mallards — Montréal" });
  await app.close();
  await launch();
  await page.getByLabel("Settings", { exact: true }).click();
  await expect(page.getByLabel("Channel name")).toHaveValue(
    "Mad Mallards — Montréal",
  );
  await expect(
    page.getByRole("button", { name: "Dark", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByLabel("Current channel").locator("option"),
  ).toHaveCount(2);
  await page.screenshot({ path: "test-results/settings-dark.png" });
  await page.getByRole("button", { name: "Light", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Light", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: "test-results/settings-light.png" });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ width: 960, height: 640 }),
  );
  await expect(page.locator(".main-footer")).toBeInViewport();
  await page.screenshot({ path: "test-results/settings-compact.png" });
  await expect(
    page.getByRole("button", { name: "Choose backup" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Expand sidebar" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(
    page.getByRole("button", { name: "Expand sidebar" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Research", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Video topic research" })
      .getByRole("heading", { name: "Research your next video idea" }),
  ).toBeVisible();
});
test("backup preview, cancellation, restore and restart use real SQLite data", async () => {
  await create("Original workspace");
  const path = join(data, "roundtrip.creatorbackup");
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [path],
    });
  }, path);
  await page.getByLabel("Settings", { exact: true }).click();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.getByRole("status")).toContainText(
    "Backup export finished",
  );
  expect(JSON.parse(readFileSync(path, "utf8")).workspaces[0].name).toBe(
    "Original workspace",
  );
  await page.getByLabel("Channel name").fill("Newer workspace");
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByRole("status")).toContainText("Channel name saved");
  await page.getByRole("button", { name: "Choose backup" }).click();
  await expect(page.getByRole("dialog")).toContainText("Original workspace");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await expect(page.getByLabel("Channel name")).toHaveValue("Newer workspace");
  await page.getByRole("button", { name: "Choose backup" }).click();
  await page.getByRole("button", { name: "Restore all data" }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await expect(page.getByRole("status")).toContainText("Backup restored");
  await app.close();
  await launch();
  await page.getByLabel("Settings", { exact: true }).click();
  await expect(page.getByLabel("Channel name")).toHaveValue(
    "Original workspace",
  );
});
test("renderer is sandboxed with a narrow API and rejects invalid input", async () => {
  const exposed = await page.evaluate(() => ({
    node: typeof (globalThis as unknown as { require: unknown }).require,
    keys: Object.keys(window.desktop),
    runtime: window.desktop.runtime,
  }));
  expect(exposed.runtime).toEqual({ sandboxed: true, contextIsolated: true });
  expect(exposed.node).toBe("undefined");
  expect(exposed.keys).not.toContain("invoke");
  const invalid = await page.evaluate(() =>
    (window.desktop as DesktopCore).createWorkspace({ name: "" }),
  );
  expect(invalid.ok).toBe(false);
  const state = await page.evaluate(() => window.desktop.getState());
  expect(state.ok && state.value.workspaces).toEqual([]);
  const csp = await page
    .locator('meta[http-equiv="Content-Security-Policy"]')
    .getAttribute("content");
  expect(csp).toContain("connect-src 'none'");
});

test("project ideas work offline and survive restart in a compact dark window", async () => {
  await create("Ideas channel");
  await page.getByRole("button", { name: "Projects", exact: true }).click();
  const projects = page.getByRole("region", { name: "Video idea projects" });
  await expect(projects.getByText(/No ideas yet/)).toBeVisible();
  for (const [title, hook] of [["Boondocking for beginners", ""], ["Hitch noises explained", "Hear that clunk?"]]) {
    await projects.getByRole("button", { name: "New idea" }).click();
    const editor = page.getByRole("dialog", { name: "Save an idea" });
    await editor.getByLabel("Your working title").fill(title!);
    await editor.getByLabel("Hook").fill(hook!);
    await editor.getByLabel("New checklist step").fill(`Outline ${title}`);
    await editor.getByRole("button", { name: "Save idea" }).click();
    await expect(editor).toHaveCount(0);
  }
  await expect(projects.getByRole("article").first()).toHaveAccessibleName("Hitch noises explained");
  await projects.getByLabel("Status of Boondocking for beginners").selectOption("ready");
  await expect(projects.getByRole("article").first()).toHaveAccessibleName("Boondocking for beginners");
  await projects.getByLabel("Outline Boondocking for beginners").check();
  await expect(projects.getByRole("article").first()).toContainText("1 of 4 steps done");
  await projects.getByLabel("Search ideas").fill("clunk");
  await expect(projects.getByRole("article")).toHaveCount(1);
  page.once("dialog", (dialog) => void dialog.accept());
  await projects.getByRole("button", { name: "Delete" }).click();
  await expect(projects.getByText("Idea deleted.")).toBeVisible();
  await page.getByLabel("Settings", { exact: true }).click();
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await app.close();
  await launch();
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.setBounds({ width: 960, height: 640 }));
  await page.getByRole("button", { name: "Projects", exact: true }).click();
  const card = page.getByRole("article", { name: "Boondocking for beginners" });
  await expect(card.getByLabel("Outline Boondocking for beginners")).toBeChecked();
  await expect(page.getByRole("article")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/projects-dark.png" });
  const manifest = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
  const state = await page.evaluate(() => window.desktop.getState());
  expect(state.ok && state.value.version).toBe(manifest.version);
});

test("a second launch focuses the existing instance", async () => {
  await create("Single instance workspace");
  const child = spawn(
    executablePath,
    process.env.CREATOR_DESK_TEST_EXECUTABLE ? [] : [root],
    { env: { ...process.env, CREATOR_DESK_DATA_DIR: data }, stdio: "ignore" },
  );
  const exitCode = await new Promise<number | null>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Second launch did not exit"));
    }, 10000);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
  expect(exitCode).toBe(0);
  expect(
    await app.evaluate(
      ({ BrowserWindow }) => BrowserWindow.getAllWindows().length,
    ),
  ).toBe(1);
  await expect(
    page.getByRole("heading", { name: "Connect your YouTube channel" }),
  ).toBeVisible();
});

test("imports real CSV snapshots, explores metrics and preserves data across restart", async () => {
  await create("Import test channel");
  await page
    .getByRole("button", { name: "Saved reports & imports", exact: true })
    .click();
  async function choose(file: string) {
    await app.evaluate(
      ({ dialog }, file) => {
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [file],
        });
      },
      resolve("tests/fixtures", file),
    );
    await page
      .getByRole("button", { name: "Import report", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toBeVisible();
  }
  async function saveVideo() {
    const modal = page.getByRole("dialog");
    await modal.getByLabel("Channel / report label").fill("Fixture channel");
    await modal.getByLabel("Start date", { exact: true }).fill("2026-10-01");
    await modal.getByLabel("End date", { exact: true }).fill("2026-10-28");
    await modal
      .getByRole("button", { name: "Import report", exact: true })
      .click();
    await expect(modal).not.toBeVisible();
  }
  await choose("videos.csv");
  await expect(page.getByRole("dialog")).toContainText("2 video records");
  await saveVideo();
  await expect(page.locator(".metric").first()).toContainText("1,500");
  await expect(page.locator(".analytics-table tbody tr")).toHaveCount(2);
  await expect(
    page.getByRole("columnheader", { name: "Impressions" }),
  ).toBeVisible();
  await expect(page.locator(".analytics-table tbody tr").first()).toContainText(
    "15,000",
  );
  await page.getByRole("button", { name: "Impressions", exact: true }).click();
  await expect(page.locator(".analytics-table tbody tr").first()).toContainText(
    "15,000",
  );
  await expect(page.locator(".analytics-table tbody tr").first()).toContainText(
    "1:05",
  );
  await expect(page.locator(".analytics-table tbody tr").first()).toContainText(
    "6.25",
  );
  await page.getByRole("button", { name: "CTR (%)", exact: true }).click();
  await expect(page.locator(".analytics-table tbody tr").first()).toContainText(
    "1:02:03",
  );
  await page.getByRole("button", { name: "Views", exact: true }).click();
  await page
    .getByRole("button", { name: "Manage reports", exact: true })
    .click();
  await page.getByLabel("Report name", { exact: true }).fill("Autumn review");
  await page
    .getByRole("button", { name: "Save report name", exact: true })
    .click();
  await expect(page.getByLabel("Saved report")).toContainText("Autumn review");
  await page
    .getByRole("button", { name: "Manage reports", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Delete selected report", exact: true })
    .click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page
    .getByRole("button", { name: "Delete selected report", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Delete report", exact: true })
    .click();
  await expect(page.getByLabel("Saved report")).not.toBeVisible();
  await page
    .getByRole("button", { name: "Manage reports", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Restore Autumn review", exact: true })
    .click();
  await expect(page.locator(".metric").first()).toContainText("1,500");
  await page
    .getByRole("button", { name: "Manage reports", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Delete selected report", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Delete report", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Manage reports", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "Permanently remove Autumn review",
      exact: true,
    })
    .click();
  await expect(page.getByRole("dialog")).toContainText("cannot be undone");
  await page
    .getByRole("button", { name: "Remove permanently", exact: true })
    .click();
  await choose("videos.csv");
  await saveVideo();
  await page.screenshot({ path: "test-results/imported-videos.png" });
  await page.getByLabel("Search report").fill("honest");
  await expect(page.locator(".analytics-table tbody tr")).toHaveCount(1);
  await expect(page.locator(".metric").first()).toContainText("500");
  await page.getByLabel("Search report").fill("");
  await expect(page.locator(".analytics-table tbody tr")).toHaveCount(2);
  await choose("videos.csv");
  await saveVideo();
  await expect(page.locator(".dashboard-notice")).toContainText(
    "already imported",
  );
  await expect(page.getByLabel("Saved report").locator("option")).toHaveCount(
    1,
  );
  await choose("daily.csv");
  const modal = page.getByRole("dialog");
  await expect(modal.getByLabel("Start date", { exact: true })).toHaveValue(
    "2026-10-01",
  );
  await modal
    .getByRole("button", { name: "Import report", exact: true })
    .click();
  await expect(modal).not.toBeVisible();
  await expect(page.locator(".metric").first()).toContainText("350");
  await expect(page.getByLabel("Saved report").locator("option")).toHaveCount(
    2,
  );
  await expect(
    page.getByRole("img", { name: /Daily views from/ }),
  ).toBeVisible();
  await page.getByLabel("From", { exact: true }).fill("2026-10-02");
  await expect(page.locator(".metric").first()).toContainText("250");
  await expect(page.locator(".analytics-table tbody tr")).toHaveCount(2);
  await page.screenshot({ path: "test-results/imported-daily.png" });
  await page.getByLabel("From", { exact: true }).fill("2027-01-01");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue(
    "2027-01-01",
  );
  await expect(page.locator(".metric").first()).toContainText("—");
  await expect(page.getByRole("alert")).not.toBeVisible();
  await page.getByRole("button", { name: "Reset dates", exact: true }).click();
  await expect(page.locator(".metric").first()).toContainText("350");
  await app.close();
  await launch();
  await page
    .getByRole("button", { name: "Saved reports & imports", exact: true })
    .click();
  await expect(page.locator(".metric").first()).toContainText("350");
  await expect(page.getByLabel("Saved report").locator("option")).toHaveCount(
    2,
  );
  const backupFile = join(data, "analytics.creatorbackup");
  await app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, backupFile);
  await page.getByLabel("Settings", { exact: true }).click();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.getByRole("status")).toContainText(
    "Backup export finished",
  );
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  await page
    .getByRole("button", { name: "Saved reports & imports", exact: true })
    .click();
  await page.getByRole("button", { name: "Add channel", exact: true }).click();
  const createModal = page.getByRole("dialog");
  await createModal.getByLabel("Channel name").fill("Isolated workspace");
  await createModal
    .getByRole("button", { name: "Add channel", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Connect your YouTube channel" }),
  ).toBeVisible();
  await expect(page.getByLabel("Saved report")).not.toBeVisible();
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
  }, backupFile);
  await page.getByLabel("Settings", { exact: true }).click();
  await page
    .getByRole("button", { name: "Choose backup", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Restore all data", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  await page
    .getByRole("button", { name: "Saved reports & imports", exact: true })
    .click();
  await expect(page.locator(".metric").first()).toContainText("350");
  await expect(page.getByLabel("Saved report").locator("option")).toHaveCount(
    2,
  );
});

test("YouTube setup rejects invalid credentials and cached channel totals survive restart", async () => {
  await create("YouTube workspace");
  await page.getByLabel("Settings", { exact: true }).click();
  const connection = page.getByRole("region", { name: "YouTube connection" });
  await expect(
    connection.getByText("Read-only access to your channel."),
  ).toBeVisible();
  const beforeConnection = await page.evaluate(() =>
    window.desktop.getYouTube(),
  );
  if (beforeConnection.ok && beforeConnection.value.configured)
    await expect(
      connection.getByRole("button", { name: "Connect YouTube", exact: true }),
    ).toBeVisible();
  const guide = connection.locator("details.google-setup");
  if (!(await guide.evaluate((node) => (node as HTMLDetailsElement).open)))
    await guide.locator("summary").click();
  const file = join(data, "invalid-client.json");
  writeFileSync(file, JSON.stringify({ web: { client_id: "wrong-client" } }));
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
  }, file);
  await connection
    .getByRole("button", { name: "Import Google credentials" })
    .click();
  await expect(connection.getByRole("alert")).toContainText("Desktop app");
  expect(await page.evaluate(() => window.desktop.getYouTube())).toMatchObject({
    ok: true,
    value: {
      configured: beforeConnection.ok
        ? beforeConnection.value.configured
        : false,
      connected: false,
    },
  });
  await app.close();
  const db = new DatabaseSync(join(data, "creator.db"));
  const id = JSON.parse(
    String(
      db
        .prepare("SELECT value FROM settings WHERE key='selectedWorkspaceId'")
        .get()!.value,
    ),
  );
  db.prepare("INSERT INTO settings VALUES(?,?)").run(
    `youtube-snapshot-${id}`,
    JSON.stringify({
      id: "UC1234567890123456789012",
      title: "Cached channel fixture",
      views: 12345,
      subscribers: null,
      videos: 7,
      syncedAt: "2026-10-28T12:00:00.000Z",
    }),
  );
  db.close();
  await launch();
  const cached = page.getByRole("region", { name: "Channel history" });
  await expect(cached.getByText("Cached channel fixture")).toBeVisible();
  await expect(cached.getByText("12,345", { exact: true })).toBeVisible();
  await expect(cached.getByText("Unavailable", { exact: true })).toBeVisible();
  await page.screenshot({ path: "test-results/youtube-cache.png" });
});

test("synchronizes daily analytics and uploads through the protected main-process bridge", async () => {
  await create("Live sync fixture");
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.setBounds({ width: 960, height: 640 }),
  );
  const state = await page.evaluate(() => window.desktop.getState());
  if (!state.ok) throw new Error("State unavailable");
  const id = state.value.selectedWorkspaceId!;
  const scopes = [
    "https://www.googleapis.com/auth/youtube.readonly",
    "https://www.googleapis.com/auth/yt-analytics.readonly",
  ];
  const client = {
    client_id: "fixture.apps.googleusercontent.com",
    client_secret: "fixture-only",
  };
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64");
  writeFileSync(
    join(data, "credentials.json"),
    JSON.stringify({
      "youtube-client": encode(client),
      [`youtube-${id}`]: encode({
        client,
        tokens: {
          access_token: "fixture-access",
          refresh_token: "fixture-refresh",
          expiresAt: Date.now() + 3600000,
          scopes,
        },
      }),
      [`youtube-edit-${id}`]: encode({
        client, channelId: "UC1234567890123456789012",
        tokens: {
          access_token: "fixture-editor",
          refresh_token: "fixture-editor-refresh",
          expiresAt: Date.now() + 3600000,
          scopes: [...scopes, "https://www.googleapis.com/auth/youtube.force-ssl"],
        },
      }),
    }),
  );
  await app.evaluate(({ safeStorage }) => {
    // Isolated synthetic credentials: no OS keyring or actual Google access is used by this test.
    safeStorage.isEncryptionAvailable = () => true;
    safeStorage.getSelectedStorageBackend = () => "gnome_libsecret";
    safeStorage.decryptString = (value) => value.toString();
    safeStorage.encryptString = (value) => Buffer.from(value);
    let changedTitle = "Fixture upload";
    const postedReplies: { id: string; snippet: Record<string, unknown> }[] = [];
    let laterComment = false;
    Object.assign(globalThis, {
      fixturePosts: postedReplies, fixtureLaterComment: () => { laterComment = true; },
    });
    globalThis.fetch = async (raw, init) => {
      const url = new URL(String(raw));
      const channel = "UC1234567890123456789012";
      if (url.hostname === "youtubeanalytics.googleapis.com" &&
          url.searchParams.get("dimensions") === "elapsedVideoTimeRatio") {
        if (url.searchParams.get("filters") !== "video==abcdefghijk")
          throw new Error("Retention request must target exactly the selected video");
        return Response.json({
          columnHeaders: [
            { name: "elapsedVideoTimeRatio" },
            { name: "audienceWatchRatio" },
            { name: "relativeRetentionPerformance" },
          ],
          rows: [[0, 1.4, 0.9], [0.5, 0.75, 0.6], [1, 0.2, 0.4]],
        });
      }
      const dimension = url.searchParams.get("dimensions");
      if (url.hostname === "youtubeanalytics.googleapis.com" && dimension !== "day") {
        const audience: Record<string, unknown[][]> = {
          "": [[150, 600, 7, 2].slice(0, url.searchParams.get("metrics")!.split(",").length)],
          insightTrafficSourceType: [["YT_SEARCH", 90, 400], ["SHORTS", 60, 200]],
          insightTrafficSourceDetail: [["fixture upload", 30, 90], ["rv battery bank", 20, 80]],
          video: [["abcdefghijk", 150, 600, 6, 1]],
          country: [["CA", 40, 160], ["US", 100, 400]],
          deviceType: [["MOBILE", 50, 100], ["TV", 100, 500]],
          subscribedStatus: [["SUBSCRIBED", 60, 300], ["UNSUBSCRIBED", 90, 300]],
          "ageGroup,gender": [["age55-64", "male", 61.5], ["age65-", "female", 30]],
        };
        const names = [...(dimension ? dimension.split(",") : []), ...url.searchParams.get("metrics")!.split(",")];
        return Response.json({
          columnHeaders: names.map((name) => ({ name })), rows: audience[dimension ?? ""],
        });
      }
      if (url.hostname === "youtubeanalytics.googleapis.com")
        return Response.json({
          columnHeaders: [
            "day",
            "views",
            "estimatedMinutesWatched",
            "subscribersGained",
            "subscribersLost",
          ].map((name, i) => ({
            name,
            columnType: i ? "METRIC" : "DIMENSION",
            dataType: i ? "INTEGER" : "STRING",
          })),
          rows: [
            ["2026-01-01", 100, 120, 5, 1],
            ["2026-01-03", 50, 60, 0, 2],
          ].filter(
            (row) =>
              String(row[0]) >= url.searchParams.get("startDate")! &&
              String(row[0]) <= url.searchParams.get("endDate")!,
          ),
        });
      if (url.href === "http://localhost:11434/api/chat") {
        if (/Helpful viewer|fixture-editor|fixture-comment/.test(String(init?.body)))
          throw new Error("AI drafts must not receive names, IDs or credentials");
        if (/alternative titles/.test(String(init?.body)))
          return Response.json({ message: { content: JSON.stringify({ titles: [
            { title: "Fixture upload: battery tour", improves: "specificity", reason: "Names what the tour covers." },
            { title: "9 fixture secrets", improves: "hook", reason: "Gets more views." },
          ] }) } });
        if (/description draft/.test(String(init?.body)))
          return Response.json({ message: { content: JSON.stringify({
            description: "We walk through the battery bay. Buy it at https://invented.example.com/deal.",
          }) } });
        if (/Review the tags/.test(String(init?.body)))
          return Response.json({ message: { content: JSON.stringify({
            add: [{ tag: "battery bay", reason: "The video shows it." }], remove: [],
          }) } });
        return Response.json({ message: { content: JSON.stringify({ reply: "Drafted: mount it low and fuse it." }) } });
      }
      if (url.hostname !== "www.googleapis.com")
        throw new Error("Unexpected test endpoint");
      // A second public channel: six comparable uploads, one with ten times the usual views.
      const rival = "UC9999999999999999999999";
      if (url.pathname.endsWith("/channels") && url.searchParams.get("id") === rival)
        return Response.json({ items: [{
          id: rival, snippet: { title: "Fixture research channel" },
          statistics: { subscriberCount: "4200" },
          contentDetails: { relatedPlaylists: { uploads: "UUrival" } },
        }] });
      if (url.pathname.endsWith("/playlistItems") && url.searchParams.get("playlistId") === "UUrival")
        return Response.json({ items: [1, 2, 3, 4, 5, 6].map((n) =>
          ({ contentDetails: { videoId: `rivalvideo${n}` } })) });
      if (url.pathname.endsWith("/channels") && url.searchParams.get("part") === "statistics")
        return Response.json({ items: [{ id: rival, statistics: { subscriberCount: "4200" } }] });
      if (url.pathname.endsWith("/videos") && url.searchParams.get("part") === "snippet,statistics")
        return Response.json({ items: [{
          id: "zzzzzzzzzzz", statistics: { viewCount: "2500" },
          snippet: { title: "RV solar battery upgrade", channelId: rival, channelTitle: "Fixture research channel", publishedAt: "2026-01-04T10:00:00Z" },
        }] });
      if (url.pathname.endsWith("/videos") && url.searchParams.get("id")?.startsWith("rivalvideo"))
        return Response.json({ items: [1, 2, 3, 4, 5, 6].map((n) => ({
          id: `rivalvideo${n}`,
          snippet: {
            title: n === 4 ? "Tiny battery, huge winter"
              : n === 2 && Reflect.get(globalThis, "fixtureRivalChanged") ? "Rival upload, renamed" : `Rival upload ${n}`,
            channelId: rival,
            publishedAt: new Date(Date.now() - (20 + n) * 86_400_000).toISOString(),
          },
          statistics: { viewCount: n === 4 ? "10000" : "1000" },
          contentDetails: { duration: "PT12M" },
        })) });
      if (url.pathname.endsWith("/channels"))
        return Response.json({
          items: [
            url.searchParams.get("part") === "contentDetails"
              ? {
                  id: channel,
                  contentDetails: {
                    relatedPlaylists: { uploads: "UUfixture" },
                  },
                }
              : {
                  id: channel,
                  snippet: {
                    title: "Fixture channel",
                    publishedAt: "2026-01-01T00:00:00Z",
                  },
                  statistics: {
                    viewCount: "999",
                    subscriberCount: "50",
                    videoCount: "1",
                  },
                },
          ],
        });
      if (url.pathname.endsWith("/commentThreads")) {
        const one = url.searchParams.get("id");
        const later = { id: "fixture-later", snippet: {
          channelId: channel, videoId: "abcdefghijk", totalReplyCount: 0,
          topLevelComment: { id: "fixture-later", snippet: {
            authorDisplayName: "Later viewer", authorChannelId: { value: "UC0000000000000000000000" },
            textOriginal: "Just found this video!",
            publishedAt: "2026-11-15T10:00:00Z", updatedAt: "2026-11-15T10:00:00Z",
          } },
        } };
        return Response.json({ items: [...(laterComment ? [later] : []), {
          id: "fixture-thread",
          snippet: {
            channelId: channel, videoId: "abcdefghijk", canReply: true,
            topLevelComment: {
              id: "fixture-comment",
              snippet: {
                authorDisplayName: "Helpful viewer",
                authorChannelId: { value: "UC0000000000000000000000" },
                textOriginal: "Can you explain the battery installation?",
                publishedAt: "2026-11-14T10:00:00Z",
                updatedAt: "2026-11-14T10:00:00Z",
              },
            },
            totalReplyCount: postedReplies.length,
          },
          ...(postedReplies.length && !one ? { replies: { comments: postedReplies } } : {}),
        }, {
          id: "fixture-long-thread",
          snippet: {
            channelId: channel, videoId: "zzzzzzzzzzz", totalReplyCount: 2,
            topLevelComment: {
              id: "fixture-long-comment",
              snippet: {
                authorDisplayName: "Curious viewer",
                authorChannelId: { value: "UC0000000000000000000000" },
                textOriginal: "Which inverter did you choose?",
                publishedAt: "2026-11-13T10:00:00Z", updatedAt: "2026-11-13T10:00:00Z",
              },
            },
          },
        }].filter((thread) => !one || thread.id === one) });
      }
      if (url.pathname.endsWith("/comments") && init?.method === "POST") {
        if ((init.headers as Record<string, string>).Authorization !== "Bearer fixture-editor")
          throw new Error("Posting must use the separate permission");
        const { snippet } = JSON.parse(String(init.body));
        const now = new Date().toISOString();
        const reply = { id: `fixture-comment.${postedReplies.length + 1}`, snippet: {
          ...snippet, authorDisplayName: "Fixture channel", authorChannelId: { value: channel },
          publishedAt: now, updatedAt: now,
        } };
        postedReplies.push(reply);
        return Response.json(reply);
      }
      if (url.pathname.endsWith("/comments") &&
          (url.searchParams.has("id") || url.searchParams.get("parentId") === "fixture-comment"))
        return Response.json({ items: postedReplies });
      if (url.pathname.endsWith("/comments")) {
        if (url.searchParams.get("parentId") !== "fixture-long-comment")
          throw new Error("Replies must target the selected comment");
        return Response.json({ items: ["viewer", "owner"].map((who, n) => ({
          id: `fixture-reply-${who}`,
          snippet: {
            authorDisplayName: who === "owner" ? "Fixture channel" : "Another viewer",
            authorChannelId: { value: who === "owner" ? channel : "UC0000000000000000000000" },
            textOriginal: who === "owner" ? "The 2000 watt model." : "I want to know too.",
            publishedAt: `2026-11-13T1${n + 1}:00:00Z`, updatedAt: `2026-11-13T1${n + 1}:00:00Z`,
          },
        })) });
      }
      if (url.pathname.endsWith("/search"))
        return Response.json({
          items: [{
            id: { videoId: "zzzzzzzzzzz" },
            snippet: {
              title: "RV solar battery upgrade",
              channelId: "UC9999999999999999999999",
              channelTitle: "Fixture research channel",
              publishedAt: "2026-01-04T10:00:00Z",
            },
          }],
        });
      if (url.pathname.endsWith("/videos") && init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        if (init.headers && (init.headers as Record<string, string>).Authorization !== "Bearer fixture-editor")
          throw new Error("Write must use editing permission");
        if (body.id !== "abcdefghijk" || body.snippet.categoryId !== "22")
          throw new Error("Write must preserve YouTube video category");
        if (body.snippet.description !== "" ||
            JSON.stringify(body.snippet.tags) !== JSON.stringify(["RV Solar", "rv solar"]))
          throw new Error("Unapproved description or tags must not be modified");
        changedTitle = body.snippet.title;
        return Response.json({ id: "abcdefghijk" });
      }
      if (url.pathname.endsWith("/videos") && url.searchParams.get("part") === "snippet")
        return Response.json({ items: [{
          id: "abcdefghijk",
          snippet: {
            channelId: channel, title: changedTitle, categoryId: "22",
            description: "", tags: ["RV Solar", "rv solar"],
          },
        }] });
      if (url.pathname.endsWith("/videos") && url.searchParams.get("part") === "statistics")
        return Response.json({ items: [{
          id: "zzzzzzzzzzz",
          statistics: { viewCount: "2500" },
        }] });
      if (url.pathname.endsWith("/playlistItems"))
        return Response.json({
          items: [{ contentDetails: { videoId: "abcdefghijk" } }],
        });
      if (url.pathname.endsWith("/videos"))
        return Response.json({
          items: [
            {
              id: "abcdefghijk",
              snippet: {
                channelId: channel,
                title: "Fixture upload",
                publishedAt: "2026-01-02T12:00:00Z",
              },
              statistics: { viewCount: "99" },
              contentDetails: { duration: "PT2M5S" },
            },
          ],
        });
      throw new Error("Unexpected test endpoint");
    };
  });
  await page.getByLabel("Settings", { exact: true }).click();
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  const history = page.getByRole("region", { name: "Channel history" });
  await expect(
    history.getByText("Channel history updated and saved locally."),
  ).toBeVisible();
  const cache = await page.evaluate(() => window.desktop.getChannelHistory());
  if (!cache.ok || !cache.value) throw new Error("History missing");
  expect(cache.value.daily?.rows).toHaveLength(2);
  expect(cache.value.uploads?.rows).toHaveLength(1);
  // Startup can retain a different analytics sub-tab; explicitly open the
  // connected-channel library before asserting its table contents.
  await page.getByRole("button", { name: "Connected channel", exact: true }).click();
  const videoLibrary = page.getByRole("region", { name: "Channel video library" });
  await expect(videoLibrary.getByText("Fixture upload", { exact: true })).toBeVisible();
  await expect(videoLibrary.locator(".video-id")).toHaveText("abcdefghijk");
  // vidIQ-alternative Research must provide real public metadata, not a placeholder.
  await page.getByRole("button", { name: "Research", exact: true }).click();
  const research = page.getByRole("region", { name: "Video topic research" });
  await research.getByLabel("Search YouTube topics or keywords").fill("RV solar");
  await research.getByRole("button", { name: "Research videos" }).click();
  await expect(research.getByRole("heading", { name: "RV solar battery upgrade" })).toBeVisible();
  await expect(research.getByText(/2,500/)).toBeVisible();
  await expect(research.getByText(/39 research searches remaining today/)).toBeVisible();
  // Research becomes an original idea, and a source title cannot be reused as the concept.
  await research.getByRole("button", { name: "Save an idea" }).click();
  const editor = page.getByRole("dialog", { name: "Save an idea" });
  await editor.getByLabel("Your working title").fill("RV Solar Battery Upgrade!");
  await editor.getByRole("button", { name: "Save idea" }).click();
  await expect(editor.getByRole("alert")).toContainText("Write your own working title");
  await editor.getByLabel("Your working title").fill("One winter on a tiny battery");
  await editor.getByLabel("Hook").fill("We ran out of power on night one");
  await editor.getByLabel("New checklist step").fill("Film the battery bay");
  await editor.getByRole("button", { name: "Add step" }).click();
  await page.screenshot({ path: "test-results/idea-editor.png" });
  await editor.getByRole("button", { name: "Save idea" }).click();
  await expect(research.getByText("Idea saved. Find it in Projects.")).toBeVisible();
  await expect(research.getByText("Used in 1 saved idea")).toBeVisible();
  await research.getByRole("button", { name: "Watch channel Fixture research channel" }).click();
  await expect(research.getByText("Fixture research channel added to Competitors.")).toBeVisible();
  await page.getByRole("button", { name: "Competitors", exact: true }).click();
  const competitors = page.getByRole("region", { name: "Competitor watchlist" });
  await expect(competitors.getByText(/79 channel\s+checks left today/)).toBeVisible();
  const breakout = competitors.getByRole("article", { name: "Tiny battery, huge winter" });
  await expect(breakout.getByText("10.0× typical")).toBeVisible();
  await expect(competitors.getByRole("article", { name: "Rival upload 1" })).toBeVisible();
  await competitors.getByLabel("Only 2× or more").check();
  await expect(competitors.getByRole("article", { name: /Rival upload/ })).toHaveCount(0);
  await breakout.getByRole("button", { name: "Save an idea" }).click();
  await expect(page.getByRole("dialog", { name: "Save an idea" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await competitors.getByLabel("Add a channel").fill("https://example.com/nope");
  await competitors.getByRole("button", { name: "Watch channel" }).click();
  await expect(competitors.getByRole("alert")).toContainText("Enter a channel ID");
  await competitors.getByRole("button", { name: "Update Fixture research channel" }).click();
  await expect(competitors.getByText(/78 channel\s+checks left today/)).toBeVisible();
  // A change shows up only after a second check, with what it replaced.
  const changes = competitors.getByRole("region", { name: "What changed" });
  await expect(changes.getByText(/Changes appear after a channel's second check/)).toBeVisible();
  await app.evaluate(() => { Reflect.set(globalThis, "fixtureRivalChanged", true); });
  await competitors.getByRole("button", { name: "Update Fixture research channel" }).click();
  await expect(changes.getByText("New title · new: Rival upload, renamed")).toBeVisible();
  await expect(changes.getByText("Was: Rival upload 2")).toBeVisible();
  await page.screenshot({ path: "test-results/competitors.png", fullPage: true });
  await changes.getByRole("button", { name: "Mark all as seen" }).click();
  await expect(changes.getByText("New title: Rival upload, renamed")).toBeVisible();
  await expect(competitors.getByLabel("Check these channels")).toHaveValue("");
  await competitors.getByLabel("Check these channels").selectOption("12");
  await expect(competitors.getByText(/They use up to 6 of the 10,000 units/)).toBeVisible();
  await competitors.getByLabel("Check these channels").selectOption("");
  await page.getByRole("button", { name: "Optimize", exact: true }).click();
  const optimize = page.getByRole("region", { name: "Video optimization recommendations" });
  const card = optimize.locator(".optimize-feed-card");
  await expect(card).toHaveCount(1);
  await expect(card.getByText("Add a factual video summary")).toBeVisible();
  await expect(card.getByText("Remove duplicate tags")).toBeVisible();
  await expect(card.getByRole("img", { name: "Thumbnail unavailable" })).toBeVisible();
  await card.getByText("Edit recommendations for this video").click();
  await expect(card.getByLabel("Proposed title")).toHaveValue("Fixture upload");
  await expect(card.getByRole("region", { name: "Saved performance" })).toBeVisible();
  await optimize.getByText(/^Where to look first/).click();
  await expect(optimize.getByText(/No video stands out in the saved data/)).toBeVisible();
  await optimize.getByText(/^Where to look first/).click();
  // Versions are local copies; loading one edits the draft and can be undone.
  await card.getByText(/^Saved versions/).click();
  await card.getByLabel("Version name").fill("Original wording");
  await card.getByRole("button", { name: "Save this draft as a version" }).click();
  const versions = card.getByRole("list", { name: "Versions of Fixture upload" });
  await expect(versions.getByRole("listitem")).toHaveCount(3);
  await card.getByLabel("Proposed title").fill("Another title");
  await versions.getByRole("button", { name: "Load Original wording into your draft" }).click();
  await expect(card.getByLabel("Proposed title")).toHaveValue("Fixture upload");
  await card.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(card.getByLabel("Proposed title")).toHaveValue("Another title");
  await versions.getByRole("button", { name: "Load Original wording into your draft" }).click();
  await versions.getByRole("button", { name: "Remove version Original wording" }).click();
  await expect(versions).toHaveCount(0);
  await expect(card.getByLabel("Proposed title")).toHaveValue("Fixture upload");
  await card.getByText(/^Saved versions/).click();
  // Thumbnails are compared in memory. A renamed non-image is refused.
  const picture = join(data, "option.png");
  const fake = join(data, "fake.png");
  writeFileSync(fake, "not an image");
  writeFileSync(picture, Buffer.from(await app.evaluate(({ nativeImage }) => nativeImage
    .createFromBitmap(Buffer.alloc(320 * 320 * 4, 120), { width: 320, height: 320 }).toPNG().toString("base64")), "base64"));
  const pick = (path: string) => app.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [chosen] });
  }, path);
  await card.getByText("Compare thumbnails").click();
  await pick(fake);
  await card.getByRole("button", { name: "Choose images" }).click();
  await expect(card.getByRole("alert")).toContainText("not a JPG or PNG");
  await pick(picture);
  await card.getByRole("button", { name: "Choose images" }).click();
  await expect(card.getByRole("img", { name: "option.png, small" })).toBeVisible();
  await expect(card.getByText(/320 pixels wide/)).toBeVisible();
  await expect(card.getByText(/Not 16:9/)).toBeVisible();
  await card.getByText("Compare thumbnails").click();
  await card.getByRole("button", { name: "Add tag Fixture upload to draft" }).click();
  await expect(card.getByLabel("Proposed tags (comma-separated)")).toHaveValue(/Fixture upload/);
  await expect(card.getByRole("checkbox", { name: "Approve tags change" })).not.toBeChecked();
  // Suggestions need their own provider permission and only ever fill the local draft.
  await expect(card.getByText(/set up a provider under/)).toBeVisible();
  await card.getByRole("button", { name: "Remove tag rv solar from draft", exact: true }).click();
  await expect(card.getByLabel("Proposed tags (comma-separated)")).toHaveValue("RV Solar, Fixture upload");
  await optimize.getByText(/^Video suggestions · AI off/).click();
  await optimize.getByLabel("Model").fill("fixture-model");
  await optimize.getByLabel(/Allow this provider to read a video's title/).check();
  await optimize.getByRole("button", { name: "Save video suggestions provider" }).click();
  await expect(optimize.getByText(/^Video suggestions · AI on/)).toBeVisible();
  await optimize.getByText(/^Video suggestions · AI on/).click();
  const transcript = join(data, "tour.srt");
  writeFileSync(transcript, "1\n00:00:01,000 --> 00:00:03,000\nWelcome to the battery bay.\n");
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, transcript);
  await card.getByText(/^Transcript · optional/).click();
  await card.getByRole("button", { name: "Choose SRT, VTT or text file" }).click();
  await expect(card.getByLabel("Transcript text")).toHaveValue("Welcome to the battery bay.");
  await card.getByRole("button", { name: "Suggest titles" }).click();
  await expect(card.getByText(/Names what the tour covers/)).toBeVisible();
  await expect(card.getByText(/gave no reason that your material supports/)).toBeVisible();
  await expect(card.getByText(/Check before using/)).toHaveCount(1);
  await card.getByRole("textbox", { name: "Title option 1" }).fill("Fixture upload: full battery tour");
  await card.getByRole("button", { name: "Use title option 1" }).click();
  await expect(card.getByLabel("Proposed title")).toHaveValue("Fixture upload: full battery tour");
  await card.getByRole("button", { name: "Draft a description" }).click();
  await expect(card.getByText(/Left out 1 sentence/)).toBeVisible();
  await card.getByRole("button", { name: "Use as my description" }).click();
  await expect(card.getByLabel("Proposed description")).toHaveValue("We walk through the battery bay.");
  // Chapters take their times from the file, and go to the local draft only.
  const timed = join(data, "long.srt");
  writeFileSync(timed, [0, 20, 40, 60].map((at, i) =>
    `${i + 1}\n00:0${Math.floor(at / 60)}:${String(at % 60).padStart(2, "0")},000 --> 00:0${Math.floor((at + 15) / 60)}:${
      String((at + 15) % 60).padStart(2, "0")},000\nPart ${i + 1} of the battery bay.\n`).join("\n"));
  await pick(timed);
  await card.getByRole("button", { name: "Choose SRT, VTT or text file" }).click();
  await card.getByText(/^Chapters ·/).click();
  await card.getByRole("button", { name: "Start from the longest pauses" }).click();
  const drafts = card.getByRole("list", { name: "Chapter drafts" });
  await expect(drafts.getByRole("listitem")).toHaveCount(3);
  await expect(card.getByRole("button", { name: "Put in my description draft" })).toBeDisabled();
  await expect(card.getByText("Give every chapter a title.")).toBeVisible();
  for (const [i, title] of ["Welcome", "Wiring", "Results"].entries())
    await drafts.getByRole("textbox").nth(i).fill(title);
  await drafts.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/chapters.png" });
  await card.getByRole("button", { name: "Put in my description draft" }).click();
  await expect(card.getByLabel("Proposed description")).toHaveValue(/^We walk through the battery bay\.\n\n0:00 Welcome\n0:\d\d Wiring\n/);
  await card.getByText(/^Chapters ·/).click();
  await card.getByRole("button", { name: "Suggest tag changes" }).click();
  await card.getByRole("button", { name: "Add suggested tag battery bay" }).click();
  await expect(card.getByLabel("Proposed tags (comma-separated)")).toHaveValue("RV Solar, Fixture upload, battery bay");
  for (const field of ["title", "description", "tags"])
    await expect(card.getByRole("checkbox", { name: `Approve ${field} change` })).not.toBeChecked();
  await expect(card.getByRole("heading", { name: "Fixture upload", exact: true })).toBeVisible();
  await card.getByRole("region", { name: "Suggestions for Fixture upload" }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/video-suggestions.png", fullPage: true });
  // Checking the wider channel, with a rule this channel chose.
  await optimize.getByText("Check more of your channel").click();
  await optimize.getByLabel(/Text every description should include/).fill("Gear links");
  await optimize.getByRole("button", { name: "Save description rules" }).click();
  await expect(optimize.getByText("Description rules saved.")).toBeVisible();
  await optimize.getByRole("button", { name: "Check uploads" }).click();
  const flagged = optimize.getByRole("list", { name: "Videos to look at" });
  await expect(flagged.getByText(/No description · 1 duplicate tag/)).toBeVisible();
  await page.screenshot({ path: "test-results/channel-check.png" });
  await page.evaluate(() => document.documentElement.setAttribute("data-appearance", "dark"));
  await page.screenshot({ path: "test-results/channel-check-dark.png" });
  await page.evaluate(() => document.documentElement.removeAttribute("data-appearance"));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await flagged.getByRole("button", { name: "Open Fixture upload in the editor" }).click();
  await expect(card).toHaveCount(1);
  await expect(card.getByLabel("Proposed title")).toHaveValue("Fixture upload: full battery tour");
  await optimize.getByText("Check more of your channel").click();
  await card.getByLabel("Proposed title").fill("Fixture upload with an accurate title");
  const reviewFilter = optimize.getByRole("checkbox", { name: /Show only videos needing review/ });
  await expect(reviewFilter).not.toBeChecked();
  await reviewFilter.check();
  await expect(card).toHaveCount(1);
  await expect(card.getByLabel("Proposed title")).toHaveValue("Fixture upload with an accurate title");
  await reviewFilter.uncheck();
  await expect(card.getByLabel("Proposed title")).toHaveValue("Fixture upload with an accurate title");
  await card.getByLabel("Proposed description").fill("UNAPPROVED DESCRIPTION");
  await card.getByLabel("Proposed tags (comma-separated)").fill("UNAPPROVED TAGS");
  await expect(card.getByRole("button", { name: "Review selected changes" })).toBeDisabled();
  await card.getByRole("checkbox", { name: "Approve title change" }).check();
  await expect(card.getByRole("checkbox", { name: "Approve description change" })).not.toBeChecked();
  await expect(card.getByRole("checkbox", { name: "Approve tags change" })).not.toBeChecked();
  await card.getByRole("button", { name: "Review selected changes" }).click();
  const approval = card.getByRole("dialog", { name: "Approve exact YouTube metadata changes" });
  await expect(approval.getByText("Before: Fixture upload")).toBeVisible();
  await expect(approval.getByText("After: Fixture upload with an accurate title")).toBeVisible();
  await expect(approval.getByText("UNAPPROVED DESCRIPTION")).toHaveCount(0);
  await expect(approval.getByText("UNAPPROVED TAGS")).toHaveCount(0);
  await approval.getByRole("button", { name: "Confirm and update this YouTube video" }).click();
  await expect(optimize.getByText(/YouTube confirmed and saved/)).toBeVisible();
  await expect(card.getByRole("heading", { name: "Fixture upload with an accurate title" })).toBeVisible();
  const changeLog = optimize.getByText("Changes made from Creator Desk");
  await changeLog.click();
  await expect(optimize.locator(".change-history").getByText("Fixture upload with an accurate title")).toBeVisible();
  await expect(optimize.locator(".change-history").getByText(/Before and after:/)).toBeVisible();
  await changeLog.click();
  await page.getByRole("button", { name: "Comments", exact: true }).click();
  const inbox = page.getByRole("region", { name: "Channel comments inbox" });
  await inbox.getByRole("button", { name: "Refresh comments" }).click();
  await expect(inbox.getByRole("heading", { name: "Helpful viewer" })).toBeVisible();
  await expect(inbox.getByText("No channel reply in this thread")).toBeVisible();
  const helpful = inbox.getByRole("article", { name: "Comment by Helpful viewer" });
  await expect(helpful.getByRole("button", { name: "Copy reply context" })).toBeVisible();
  const curious = inbox.getByRole("article", { name: "Comment by Curious viewer" });
  await expect(curious.getByText(/YouTube returned only some replies/)).toBeVisible();
  await curious.getByRole("button", { name: "Show all replies" }).click();
  await expect(curious.getByText("The 2000 watt model.")).toBeVisible();
  await expect(curious.getByText("Fixture channel (your channel)")).toBeVisible();
  await expect(curious.getByText(/Channel replied/)).toBeVisible();
  await page.screenshot({ path: "test-results/comments-inbox.png", fullPage: true });
  await inbox.getByText("What viewers ask for", { exact: true }).click();
  const asks = inbox.getByRole("region", { name: "What viewers ask for" });
  await expect(asks.getByText("Which inverter did you choose?")).toBeVisible();
  await expect(asks.getByText(/No topic comes from 3 or more viewers/)).toBeVisible();
  await expect(asks.getByText("Curious viewer")).toHaveCount(0);
  await asks.getByRole("button", { name: "Save an idea from: Which inverter did you choose?" }).click();
  const asked = page.getByRole("dialog", { name: "Save an idea" });
  await expect(asked.getByLabel("Notes")).toHaveValue("A viewer wrote: “Which inverter did you choose?”");
  await page.keyboard.press("Escape");
  await asks.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/comment-insights.png" });
  await inbox.getByText("What viewers ask for", { exact: true }).click();
  await inbox.getByRole("combobox", { name: "Video" }).selectOption("zzzzzzzzzzz");
  await expect(helpful).toHaveCount(0);
  await inbox.getByRole("combobox", { name: "Video" }).selectOption("");
  await inbox.getByRole("button", { name: "Mark all 2 matching as reviewed" }).click();
  await expect(inbox.getByText("2 comments marked reviewed.")).toBeVisible();
  await expect(curious).toHaveCount(0);
  await inbox.getByRole("button", { name: "Undo" }).click();
  await expect(helpful).toBeVisible();
  await curious.getByRole("button", { name: "Mark reviewed" }).click();
  await helpful.getByRole("button", { name: "Mark reviewed" }).click();
  await inbox.getByLabel("Show").selectOption("new");
  await expect(inbox.getByText("No comments match the selected filter and search in the current snapshot.")).toBeVisible();
  await inbox.getByLabel("Show").selectOption("unanswered");
  await expect(inbox.getByRole("heading", { name: "Helpful viewer" })).toBeVisible();
  await expect(inbox.getByLabel("Order")).toHaveValue("attention");
  await inbox.getByLabel("Search loaded comments").fill("does-not-match");
  await expect(inbox.getByRole("heading", { name: "Helpful viewer" })).toHaveCount(0);
  await expect(inbox.getByText("No comments match the selected filter and search in the current snapshot.")).toBeVisible();
  await inbox.getByLabel("Search loaded comments").fill("helpful");
  await expect(inbox.getByRole("heading", { name: "Helpful viewer" })).toBeVisible();
  await inbox.getByLabel("Order").selectOption("recent");
  await expect(inbox.getByRole("heading", { name: "Helpful viewer" })).toBeVisible();
  // Draft, edit, review, post and read back one reply. Nothing is sent before the final step.
  const posts = () => app.evaluate(() =>
    (globalThis as unknown as { fixturePosts: { snippet: { textOriginal: string; parentId: string } }[] }).fixturePosts
      .map(({ snippet }) => ({ text: snippet.textOriginal, parent: snippet.parentId })));
  await inbox.getByText(/^Posting replies/).click();
  await expect(inbox.getByText(/Posting is allowed for Fixture channel/)).toBeVisible();
  await inbox.getByLabel("Model").fill("fixture-model");
  await inbox.getByLabel(/Allow this provider to read a comment/).check();
  await inbox.getByRole("button", { name: "Save reply drafts provider" }).click();
  await helpful.getByRole("button", { name: "Write a reply" }).click();
  await expect(helpful.getByRole("button", { name: "Review reply" })).toBeDisabled();
  await helpful.getByRole("button", { name: "Draft with AI" }).click();
  const replyBox = helpful.getByLabel("Your reply to Helpful viewer");
  await expect(replyBox).toHaveValue("Drafted: mount it low and fuse it.");
  await replyBox.fill("Mount it low, fuse it, and watch the full guide.");
  await page.screenshot({ path: "test-results/reply-editor.png", fullPage: true });
  await helpful.getByRole("button", { name: "Review reply" }).click();
  const replyReview = helpful.getByRole("dialog", { name: "Review reply before posting" });
  for (const text of ["Fixture channel", "Can you explain the battery installation?", "Mount it low, fuse it, and watch the full guide."])
    await expect(replyReview.getByText(text, { exact: true })).toBeVisible();
  await replyReview.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/reply-review.png" });
  expect(await posts()).toEqual([]);
  await replyReview.getByRole("button", { name: "Keep editing" }).click();
  await expect(replyBox).toHaveValue("Mount it low, fuse it, and watch the full guide.");
  await helpful.getByRole("button", { name: "Review reply" }).click();
  await replyReview.getByRole("button", { name: "Confirm and post this reply" }).click();
  await expect(inbox.getByText("Your reply is on YouTube.")).toBeVisible();
  expect(await posts()).toEqual([{ text: "Mount it low, fuse it, and watch the full guide.", parent: "fixture-comment" }]);
  await inbox.getByLabel("Show").selectOption("responded");
  await expect(helpful.getByText("Posted and confirmed on YouTube")).toBeVisible();
  // Opt-in checks: off by default, then a later check brings in a new comment by itself.
  await expect(inbox.getByLabel("Check for new comments")).toHaveValue("");
  await inbox.getByLabel("Search loaded comments").fill("");
  await inbox.getByLabel("Show").selectOption("new");
  await app.evaluate(() => {
    (globalThis as unknown as { fixtureLaterComment: () => void }).fixtureLaterComment();
    const real = Date.now.bind(Date);
    Object.assign(globalThis, { fixtureRealNow: real });
    Date.now = () => real() + 16 * 60_000;
  });
  await inbox.getByLabel("Check for new comments").selectOption("15");
  await expect(inbox.getByRole("article", { name: "Comment by Later viewer" })).toBeVisible();
  await expect(helpful).toHaveCount(0);
  await app.evaluate(() => {
    Date.now = (globalThis as unknown as { fixtureRealNow: () => number }).fixtureRealNow;
  });
  await expect(inbox.getByText(/Next check around/)).toBeVisible();
  await page.screenshot({ path: "test-results/comment-checks.png" });
  await page.evaluate(() => document.documentElement.setAttribute("data-appearance", "dark"));
  await page.screenshot({ path: "test-results/comment-checks-dark.png" });
  await page.evaluate(() => document.documentElement.removeAttribute("data-appearance"));
  await inbox.getByLabel("Check for new comments").selectOption("");
  await expect(inbox.getByText(/Next check around/)).toHaveCount(0);
  await page.getByRole("button", { name: "Studio", exact: true }).click();
  const ownVideos = page.getByRole("region", { name: "Your channel videos" });
  await expect(ownVideos.getByRole("option", { name: /Fixture upload/ })).toHaveCount(1);
  await ownVideos.getByLabel("Your uploaded video").selectOption("abcdefghijk");
  await expect(ownVideos.locator(".studio-upload-selection")).toContainText("Fixture upload");
  await expect(ownVideos.getByText(/read-only APIs do not supply the video file/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Choose source video" })).toBeVisible();
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  await page.getByLabel("Analytics date range").selectOption("custom");
  await page.getByLabel("From", { exact: true }).fill("2026-01-02");
  await page.getByLabel("To", { exact: true }).fill("2026-01-03");
  await expect(
    page.locator(".metric-grid").getByText("50", { exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: "test-results/youtube-reports.png" });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.setBounds({ width: 1280, height: 820 }),
  );
  await page
    .getByRole("button", { name: "Expand sidebar", exact: true })
    .click();
  await page.screenshot({ path: "test-results/channel-overview.png" });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Audience", exact: true }).click();
  const audience = page.getByRole("region", { name: "Audience analytics" });
  await expect(audience.getByText(/Nothing saved for these dates yet/)).toBeVisible();
  await audience.getByRole("button", { name: "Refresh audience" }).click();
  const countries = audience.getByRole("region", { name: "Country" });
  await expect(countries.locator("tbody tr").first()).toContainText("71.4%");
  await expect(countries.getByText(/channel total for these dates is 150/)).toBeVisible();
  await expect(audience.getByRole("region", { name: "Device" }).locator("tbody tr").first()).toContainText("TV");
  await expect(audience.getByRole("region", { name: "Subscription" })).toContainText("Not subscribed");
  const demographics = audience.getByRole("region", { name: "Age and gender" });
  await expect(demographics.getByText("61.5%", { exact: true })).toBeVisible();
  await expect(demographics.getByText("Not reported", { exact: true })).toHaveCount(2);
  await page.screenshot({ path: "test-results/audience.png" });
  // Leaving and returning reads the saved copy instead of requesting again.
  await page.getByRole("button", { name: "Connected channel", exact: true }).click();
  await page.getByRole("button", { name: "Audience", exact: true }).click();
  await expect(countries.locator("tbody tr").first()).toContainText("71.4%");
  // The audit explains where growth came from, and leads into keywords.
  await page.getByRole("button", { name: "Channel audit", exact: true }).click();
  const audit = page.getByRole("region", { name: "Channel audit" });
  await audit.getByRole("button", { name: "Refresh audit" }).click();
  await expect(audit.getByRole("region", { name: "Traffic sources" }).locator("tbody tr").first()).toContainText("YouTube search");
  await expect(audit.getByRole("region", { name: "Subscribers by video" })).toContainText("These videos gained 6 of 7 subscribers");
  await expect(audit.getByRole("region", { name: "Search terms" }).locator("tbody tr").nth(1)).toContainText("None say it");
  await page.screenshot({ path: "test-results/channel-audit.png", fullPage: true });
  await audit.getByRole("button", { name: "Check where you rank" }).click();
  const keywords = page.getByRole("region", { name: "Keywords", exact: true });
  await keywords.getByRole("button", { name: "Check idea rv battery bank" }).click();
  const keyword = keywords.getByRole("article", { name: "Keyword rv battery bank" });
  await expect(keyword).toContainText("Your videos are not in the 1 result");
  await expect(keyword).toContainText("4,200");
  await expect(keywords.getByText(/38 left today/)).toBeVisible();
  await keywords.getByLabel("Check tracked keywords").selectOption("24");
  await expect(keywords.getByText(/Next check around/)).toBeVisible();
  await keyword.getByText("Who ranks now").click();
  await expect(keyword.getByRole("button", { name: "RV solar battery upgrade" })).toBeVisible();
  await page.screenshot({ path: "test-results/keywords.png", fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  await page.getByRole("button", { name: "Connected channel", exact: true }).click();
  await page.getByLabel("Search channel videos").fill("not present");
  await expect(
    page.getByText("No videos returned or matching this search."),
  ).toBeVisible();
  await page.getByLabel("Search channel videos").fill("");
  await page.getByRole("button", { name: "View retention for Fixture upload" }).click();
  const retention = page.getByRole("region", { name: "Audience retention analytics" });
  await expect(retention.getByRole("heading", { name: "Audience retention" })).toBeVisible();
  await expect(retention.getByLabel("Video")).toHaveValue("abcdefghijk");
  await retention.getByRole("button", { name: "Last 28 days" }).click();
  const end = await retention.getByLabel("To").inputValue();
  const recent = new Date(Date.parse(end + "T00:00:00Z") - 27 * 86400000)
    .toISOString().slice(0, 10);
  await expect(retention.getByLabel("From")).toHaveValue(recent);
  await retention.getByRole("button", { name: "Last 90 days" }).click();
  const longer = new Date(Date.parse(end + "T00:00:00Z") - 89 * 86400000)
    .toISOString().slice(0, 10);
  await expect(retention.getByLabel("From")).toHaveValue(longer);
  await retention.getByRole("button", { name: "All available history" }).click();
  await expect(retention.getByLabel("From")).toHaveValue("2026-01-01");
  await retention.getByRole("button", { name: "Refresh retention" }).click();
  await expect(retention.getByRole("img", { name: /Audience watch ratio curve/ })).toBeVisible();
  await expect(retention.getByRole("cell", { name: "140.0%" })).toBeVisible();
  await expect(retention.locator(".report-chart svg text", { hasText: "140%" })).toHaveCount(1);
  await expect(retention.getByText(/Relative retention compares performance/)).toBeVisible();
  await expect(retention.getByRole("columnheader", { name: "Elapsed time" })).toBeVisible();
  await expect(retention.getByRole("cell", { name: "2:05" })).toBeVisible();
  await expect(retention.getByText(/Cached locally for offline use/)).toBeVisible();
  await page.screenshot({ path: "test-results/retention-compact.png" });
  // Returning to the same tab must reopen the cached curve without a new request.
  await retention.getByRole("button", { name: "Back to channel analytics" }).click();
  await page.getByRole("button", { name: "Retention", exact: true }).click();
  await expect(page.getByRole("cell", { name: "140.0%" })).toBeVisible();
  // Native controls are reachable by keyboard even at compact window width.
  await page.getByLabel("Video").focus();
  await expect(page.getByLabel("Video")).toBeFocused();
  // Retention must remain usable at the supported minimum window size,
  // with any horizontal scrolling contained in the chart/table instead of
  // overflowing the entire application.
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.setBounds({ width: 960, height: 640 }),
  );
  expect(await page.evaluate(() =>
    document.documentElement.scrollWidth <= innerWidth
  )).toBe(true);
  await expect(retention.getByRole("img", { name: /Audience watch ratio curve/ })).toBeVisible();
  await page.screenshot({ path: "test-results/retention-light-compact.png" });

  await page.getByLabel("Settings", { exact: true }).click();
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await expect(page.getByRole("button", { name: "Dark", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  await page.getByRole("button", { name: "Retention", exact: true }).click();
  await expect(page.getByRole("cell", { name: "140.0%" })).toBeVisible();
  expect(await page.evaluate(() =>
    document.documentElement.scrollWidth <= innerWidth
  )).toBe(true);
  await page.screenshot({ path: "test-results/retention-dark-compact.png" });

  await page.getByLabel("Settings", { exact: true }).click();
  await page.getByRole("button", { name: "Light", exact: true }).click();
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  await page.getByRole("button", { name: "Connected channel", exact: true }).click();
  await app.evaluate(() => {
    const previous = globalThis.fetch;
    globalThis.fetch = async (raw, init) => {
      const url = new URL(String(raw));
      if (url.hostname !== "youtubereporting.googleapis.com")
        return previous(raw, init);
      const job = {
        id: "reach-job",
        reportTypeId: "channel_reach_basic_a1",
        name: "Reach",
        createTime: "2026-11-01T00:00:00Z",
      };
      if (url.pathname.endsWith("/reportTypes"))
        return Response.json({
          reportTypes: [{ id: job.reportTypeId, name: "Reach Basic" }],
        });
      if (url.pathname.endsWith("/jobs"))
        return Response.json(init?.method === "POST" ? job : { jobs: [job] });
      if (url.pathname.endsWith("/reports")) return Response.json({});
      throw new Error("Unexpected reporting request");
    };
  });
  await page.getByRole("button", { name: "Reach", exact: true }).click();
  const reach = page.getByRole("region", { name: "Reach analytics" });
  await reach
    .getByRole("button", { name: "Enable reach reporting", exact: true })
    .click();
  await expect(reach.getByText(/Waiting for YouTube reports/)).toBeVisible();
  await app.evaluate(() => {
    const previous = globalThis.fetch;
    globalThis.fetch = async (raw, init) => {
      const url = new URL(String(raw));
      if (
        url.hostname !== "youtubereporting.googleapis.com" ||
        (!url.pathname.endsWith("/reports") &&
          !url.pathname.startsWith("/v1/media/"))
      )
        return previous(raw, init);
      const first = {
        id: "reach-one",
        jobId: "reach-job",
        startTime: "2026-11-01T07:00:00Z",
        endTime: "2026-11-02T08:00:00Z",
        createTime: "2026-11-04T00:00:00Z",
        downloadUrl: "https://youtubereporting.googleapis.com/v1/media/one",
      };
      if (url.pathname.endsWith("/reports"))
        return Response.json({
          reports: [
            first,
            {
              ...first,
              id: "reach-three",
              startTime: "2026-11-03T08:00:00Z",
              endTime: "2026-11-04T08:00:00Z",
              downloadUrl:
                "https://youtubereporting.googleapis.com/v1/media/three",
            },
          ],
        });
      const header =
        "date,channel_id,video_id,video_thumbnail_impressions,video_thumbnail_impressions_ctr";
      return new Response(
        url.pathname.endsWith("/three")
          ? header
          : header +
              "\n20261101,UC1234567890123456789012,abcdefghijk,100,10\n20261101,UC1234567890123456789012,lmnopqrstuv,900,2",
      );
    };
  });
  await reach
    .getByRole("button", { name: "Refresh reach", exact: true })
    .click();
  await expect(reach.locator(".metric").first()).toContainText("1,000");
  await expect(reach.locator(".metric").nth(1)).toContainText("2.8%");
  await reach.getByLabel("Video").selectOption("abcdefghijk");
  await expect(reach.locator(".metric").first()).toContainText("100");
  await expect(reach.locator(".metric").nth(1)).toContainText("10%");
  await reach
    .getByRole("button", { name: "Reset reach filters", exact: true })
    .click();
  await reach.getByLabel("From", { exact: true }).fill("2026-11-02");
  await reach.getByLabel("To", { exact: true }).fill("2026-11-02");
  await expect(
    reach.getByText(/No downloaded reports cover this date range/),
  ).toBeVisible();
  await reach
    .getByRole("button", { name: "Reset reach filters", exact: true })
    .click();
  await page.screenshot({ path: "test-results/reach-light.png" });
  await page
    .getByRole("button", { name: "Connected channel", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Sync channel history", exact: true })
    .click();
  await expect(
    page.getByText("Channel and reach history updated and saved locally.", {
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Reach", exact: true }).click();
  await app.evaluate(() => {
    const previous = globalThis.fetch;
    globalThis.fetch = async (raw, init) =>
      String(raw).includes("youtubereporting.googleapis.com")
        ? Response.json({ error: {} }, { status: 403 })
        : previous(raw, init);
  });
  await reach
    .getByRole("button", { name: "Refresh reach", exact: true })
    .click();
  await expect(reach.getByRole("alert")).toContainText(
    "Enable YouTube Reporting API",
  );
  await expect(reach.locator(".metric").first()).toContainText("1,000");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  await page.getByRole("button", { name: "Reach", exact: true }).click();
  await expect(
    page
      .getByRole("region", { name: "Reach analytics" })
      .locator(".metric")
      .nth(1),
  ).toContainText("2.8%");
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.setBounds({ width: 960, height: 640 }),
  );
  await page.screenshot({ path: "test-results/reach-dark-compact.png" });
  await app.close();
  await launch();
  // Returning users start on the proactive Optimize tab. Open Dashboard
  // deliberately before asserting the persisted channel video library.
  const restoredHistory = await page.evaluate(() => window.desktop.getChannelHistory());
  expect(restoredHistory.ok).toBe(true);
  if (!restoredHistory.ok) throw new Error("Restored channel history unavailable");
  expect(restoredHistory.value?.uploads?.rows.some((video) => video.id === "abcdefghijk")).toBe(true);
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  const restoredLibrary = page.getByRole("region", { name: "Channel video library" });
  await expect(restoredLibrary.getByText("Fixture upload", { exact: true })).toBeVisible();
  await expect(restoredLibrary.locator(".video-id")).toHaveText("abcdefghijk");
  await expect(
    page.getByRole("button", { name: "Sync channel history", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Reach", exact: true }).click();
  await expect(
    page
      .getByRole("region", { name: "Reach analytics" })
      .locator(".metric")
      .first(),
  ).toContainText("1,000");
});

test("creates an AI-suggested vertical Short with real local media processing", async () => {
  await create("Shorts workspace");
  const { execFileSync } = await import("node:child_process");
  const ffmpeg =
    process.env.CREATOR_DESK_TEST_FFMPEG ||
    resolve(
      ".cache/tools",
      process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg",
    );
  const source = join(data, "source.mp4");
  const output = join(data, "finished-short.mp4");
  execFileSync(ffmpeg, [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=640x360:rate=30",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=16000",
    "-t",
    "6",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    source,
  ]);
  const { createHash } = await import("node:crypto");
  const before = createHash("sha256")
    .update(readFileSync(source))
    .digest("hex");
  await page.getByRole("button", { name: "Studio", exact: true }).click();
  async function choose(path: string) {
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [path],
      });
    }, path);
  }
  const setupArchive = resolve(
    ".cache/media-setup",
    `${process.platform}-${process.arch}`,
    process.platform === "win32" ? "download.zip" : "download.tar.xz",
  );
  await app.evaluate(async (_electron, archive) => {
    const { readFileSync } = process.getBuiltinModule("node:fs");
    const bytes = readFileSync(archive);
    globalThis.fetch = async (url) => {
      if (
        !String(url).startsWith(
          "https://github.com/jellyfin/jellyfin-ffmpeg/releases/download/v8.1.3-2/",
        )
      )
        throw new Error("Unexpected setup destination");
      return new Response(bytes);
    };
  }, setupArchive);
  await page
    .getByRole("button", { name: "Set up FFmpeg", exact: true })
    .click();
  await expect(
    page.getByText("Using app-managed FFmpeg 8.1.3 (Jellyfin build, GPLv3)."),
  ).toBeVisible({ timeout: 30000 });
  await choose(source);
  await page.getByRole("button", { name: "Choose source video" }).click();
  await expect(page.getByLabel("Short title")).toBeVisible();
  await expect
    .poll(() =>
      page.locator("video").evaluate((v) => (v as HTMLVideoElement).readyState),
    )
    .toBeGreaterThanOrEqual(1);
  await app.evaluate(() => {
    let chatCalls = 0;
    globalThis.fetch = async (raw, init) => {
      const url = String(raw);
      if (url.endsWith("/audio/transcriptions")) {
        const file = (init!.body as FormData).get("file") as Blob;
        if (!file || file.size < 1000)
          throw new Error("Missing extracted audio");
        return Response.json({
          segments: [
            { start: 1, end: 3, text: "An interesting opening." },
            { start: 3, end: 5, text: "A satisfying payoff." },
          ],
        });
      }
      if (url.endsWith("/api/chat")) {
        chatCalls++;
        if (chatCalls > 1 && !String(init!.body).includes("Corrected payoff"))
          throw new Error("Expected corrected transcript");
        return Response.json({
          message: {
            content: JSON.stringify({
              clips: [
                {
                  startCue: 0,
                  endCue: 1,
                  title: "A strong moment",
                  reason: "An opening and payoff",
                  score: 90,
                },
              ],
            }),
          },
        });
      }
      if (url.endsWith("/api/tags"))
        return Response.json({ models: [{ name: "fixture-local" }] });
      throw new Error("Unexpected test endpoint");
    };
  });
  await page.evaluate(async () => {
    const a = await window.desktop.shorts.saveAI({
      config: {
        purpose: "clips",
        kind: "ollama",
        baseURL: "http://localhost:11434",
        model: "fixture-local",
        allowed: true,
      },
      apiKey: "",
    });
    if (!a.ok) throw new Error(a.error.message);
    const b = await window.desktop.shorts.saveAI({
      config: {
        purpose: "speech",
        kind: "compatible",
        baseURL: "http://localhost:8080/v1",
        model: "fixture-speech",
        allowed: true,
      },
      apiKey: "",
    });
    if (!b.ok) throw new Error(b.error.message);
  });
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  await page.getByRole("button", { name: "Studio", exact: true }).click();
  await page.getByText(/^Clip suggestions ·/).click();
  const clipsAI = page.locator(".ai-provider", { hasText: "Clip suggestions" });
  await expect(clipsAI.getByText("1 installed model found.")).toBeVisible();
  await expect(clipsAI.locator('optgroup[label="Installed models"] option')).toHaveText("fixture-local · Ollama");
  await expect(clipsAI.locator("optgroup").first()).toHaveAttribute("label", "Installed models");
  await clipsAI.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/ai-provider.png" });
  await clipsAI.getByRole("combobox", { name: "Provider" }).selectOption({ label: "Claude (Anthropic)" });
  await expect(clipsAI.getByLabel("Base URL")).toHaveValue("https://api.anthropic.com/v1");
  await expect(clipsAI.getByText(/runs online, so the data/)).toBeVisible();
  await clipsAI.getByRole("combobox", { name: "Provider" }).selectOption({ label: "fixture-local · Ollama" });
  await expect(clipsAI.getByLabel("Model", { exact: true })).toHaveValue("fixture-local");
  await expect(clipsAI.getByLabel("Base URL")).toHaveValue("http://localhost:11434");
  await page.getByText(/^Clip suggestions ·/).click();
  await page
    .getByRole("button", { name: "Transcribe audio with selected AI" })
    .click();
  await expect(page.getByText(/2 timed cues/)).toBeVisible();
  await page
    .getByRole("button", { name: "Suggest clips with selected AI" })
    .click();
  await expect(
    page.getByRole("button", { name: "Use suggestion 1" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Use suggestion 1" }).click();
  await expect(page.getByLabel("Short title")).toHaveValue("A strong moment");
  await page.getByText("Review timed transcript", { exact: true }).click();
  await page.getByLabel("Search transcript").fill("not present");
  await expect(
    page.getByText("No captions match this search. Try another phrase."),
  ).toBeVisible();
  await page.getByLabel("Search transcript").fill("payoff");
  await expect(page.getByText(/1 matching captions/)).toBeVisible();
  await page
    .getByRole("button", { name: "Play caption 2", exact: true })
    .click();
  await expect
    .poll(() =>
      page
        .locator("video")
        .evaluate((v) => (v as HTMLVideoElement).currentTime),
    )
    .toBeGreaterThanOrEqual(3);
  await page.locator("video").evaluate((v) => (v as HTMLVideoElement).pause());
  await page
    .getByRole("button", { name: "End clip at caption 2", exact: true })
    .click();
  await expect(page.getByLabel("End (seconds)", { exact: true })).toHaveValue(
    "5",
  );
  await page.getByLabel("Search transcript").fill("");
  await page
    .getByRole("button", { name: "Start clip at caption 1", exact: true })
    .click();
  await expect(page.getByLabel("Start (seconds)", { exact: true })).toHaveValue(
    "1",
  );
  await page
    .getByRole("button", { name: "Edit caption 2", exact: true })
    .click();
  await page
    .getByLabel("Caption text", { exact: true })
    .fill("Discard this correction");
  await page.getByLabel("Caption text", { exact: true }).press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByText("A satisfying payoff.", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Edit caption 2", exact: true })
    .click();
  await page
    .getByLabel("Caption text", { exact: true })
    .fill("Corrected payoff, ready to share.");
  await page
    .getByLabel("Caption start (seconds)", { exact: true })
    .fill("3.25");
  await page.getByLabel("Caption end (seconds)", { exact: true }).fill("2");
  await page.getByRole("button", { name: "Save caption", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toHaveText(
    "Enter caption text and an end time after its start.",
  );
  await page.getByLabel("Caption end (seconds)", { exact: true }).fill("4.75");
  await page.screenshot({ path: "test-results/caption-editor.png" });
  await page.getByRole("button", { name: "Save caption", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByText("Corrected payoff, ready to share.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Use suggestion 1" }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Suggest clips with selected AI" })
    .click();
  await expect(
    page.getByRole("button", { name: "Use suggestion 1" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Save clip draft", exact: true })
    .click();
  await page.getByLabel("Burn captions into video").check();
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
  }, output);
  await page.getByRole("button", { name: "Export vertical MP4" }).click();
  await expect(page.getByText(/Exported finished-short.mp4/)).toBeVisible({
    timeout: 45000,
  });
  const probe = execFileSync(
    ffmpeg,
    ["-hide_banner", "-i", output, "-frames:v", "1", "-f", "null", "-"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  void probe;
  const { spawnSync } = await import("node:child_process");
  const metadata = spawnSync(ffmpeg, ["-hide_banner", "-i", output], {
    encoding: "utf8",
  }).stderr;
  expect(metadata).toContain("720x1280");
  expect(metadata).toContain("00:00:04.");
  expect(createHash("sha256").update(readFileSync(source)).digest("hex")).toBe(
    before,
  );
  const { readdirSync } = await import("node:fs");
  const sidecar = readdirSync(data).find(
    (name) => name.startsWith("finished-short.mp4.") && name.endsWith(".srt"),
  );
  expect(sidecar).toBeTruthy();
  const captions = readFileSync(join(data, sidecar!), "utf8");
  expect(captions).toContain("Corrected payoff, ready to share.");
  expect(captions).toContain("00:00:02,250 --> 00:00:03,750");
  expect(captions).not.toContain("A satisfying payoff.");
  await page.screenshot({ path: "test-results/shorts-studio.png" });
  // A clip with a silent middle: the pause goes, and the words stay with the sound.
  const paused = join(data, "paused.mp4");
  const tight = join(data, "tight-short.mp4");
  execFileSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30",
    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=16000",
    "-t", "6", "-af", "volume=0:enable='between(t,2,4)'",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", paused]);
  await choose(paused);
  await page.getByRole("button", { name: "Replace video (resets draft)" }).click();
  await expect(page.getByText(/paused\.mp4/).first()).toBeVisible();
  const pausedCaptions = join(data, "paused.srt");
  writeFileSync(pausedCaptions, "1\n00:00:00,200 --> 00:00:02,000\nBefore the pause.\n\n2\n00:00:04,000 --> 00:00:05,800\nAfter it ends.\n");
  await choose(pausedCaptions);
  await page.getByRole("button", { name: "Import SRT / VTT", exact: true }).click();
  await expect(page.getByText(/2 timed cues/)).toBeVisible();
  await page.getByLabel("Start (seconds)", { exact: true }).fill("1");
  await page.getByRole("button", { name: "Move to whole sentences" }).click();
  await expect(page.getByLabel("Start (seconds)", { exact: true })).toHaveValue("0.1");
  await page.getByLabel("Start (seconds)", { exact: true }).fill("0");
  await page.getByLabel("End (seconds)", { exact: true }).fill("6");
  await page.getByLabel("Remove pauses from the export").check();
  await page.getByLabel("Burn captions into video").check();
  await page.getByLabel("Caption style").selectOption("words");
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
  }, tight);
  await page.getByRole("button", { name: "Export vertical MP4" }).click();
  await expect(page.getByText(/Exported tight-short\.mp4.*Removed 1\.[67] seconds of pauses/)).toBeVisible({ timeout: 45000 });
  const tightInfo = spawnSync(ffmpeg, ["-hide_banner", "-i", tight], { encoding: "utf8" }).stderr;
  expect(tightInfo).toMatch(/Duration: 00:00:04\.[23]/);
  const moved = readdirSync(data).find((name) => name.startsWith("tight-short.mp4.") && name.endsWith(".srt"));
  expect(readFileSync(join(data, moved!), "utf8")).toMatch(/00:00:02,[23]\d\d --> 00:00:04,[01]\d\d\r?\nAfter it ends\./);
  await choose(source);
  await page.getByRole("button", { name: "Replace video (resets draft)" }).click();
  await expect(page.getByLabel("End (seconds)", { exact: true })).toHaveValue("6");
  await page.getByLabel("Short title").fill("A strong moment");
  const restored = join(data, "restored.srt");
  writeFileSync(restored, "1\n00:00:01,000 --> 00:00:03,000\nAn interesting opening.\n\n2\n00:00:03,250 --> 00:00:04,750\nCorrected payoff, ready to share.\n");
  await choose(restored);
  await page.getByRole("button", { name: "Import SRT / VTT", exact: true }).click();
  await expect(page.getByText(/2 timed cues/)).toBeVisible();
  await page.getByRole("button", { name: "Save clip draft", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save clip draft", exact: true })).toBeEnabled();
  await app.close();
  await launch();
  await page.getByRole("button", { name: "Studio", exact: true }).click();
  await expect(page.getByLabel("Short title")).toHaveValue("A strong moment");
  await expect(
    page.getByText("Using app-managed FFmpeg 8.1.3 (Jellyfin build, GPLv3)."),
  ).toBeVisible();
  const savedTranscript = await page.evaluate(() =>
    window.desktop.shorts.get(),
  );
  expect(savedTranscript.ok && savedTranscript.value.cues[1]).toEqual({
    start: 3.25,
    end: 4.75,
    text: "Corrected payoff, ready to share.",
  });
  const transcriptFile = join(data, "many-captions.srt");
  const stamp = (ms: number) =>
    `00:00:${String(Math.floor(ms / 1000)).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
  writeFileSync(
    transcriptFile,
    Array.from(
      { length: 61 },
      (_, i) =>
        `${i + 1}\n${stamp(i * 80)} --> ${stamp(i * 80 + 50)}\n${i === 50 ? "A distinctive needle caption." : "Caption content " + (i + 1)}\n`,
    ).join("\n"),
  );
  await choose(transcriptFile);
  await page
    .getByRole("button", { name: "Import SRT / VTT", exact: true })
    .click();
  await page.getByText("Review timed transcript", { exact: true }).click();
  await expect(page.locator(".transcript-cue")).toHaveCount(50);
  await page
    .getByRole("button", { name: "Next captions", exact: true })
    .click();
  await expect(page.locator(".transcript-cue")).toHaveCount(11);
  await page
    .getByRole("button", { name: "Edit caption 51", exact: true })
    .click();
  await expect(page.getByLabel("Caption text", { exact: true })).toHaveValue(
    "A distinctive needle caption.",
  );
  await page
    .getByRole("button", { name: "Discard changes", exact: true })
    .click();
  await page.getByLabel("Search transcript").fill("distinctive needle");
  await expect(page.locator(".transcript-cue")).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Edit caption 51", exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 800, height: 700 });
  await page
    .getByRole("button", { name: "Edit caption 51", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Save caption", exact: true }),
  ).toBeInViewport();
  await page.screenshot({ path: "test-results/caption-editor-small.png" });
  await page
    .getByRole("button", { name: "Discard changes", exact: true })
    .click();
});

test("Google setup displays exact URLs and opens only fixed destinations in the system browser", async () => {
  await create("Google setup");
  await page.getByLabel("Settings", { exact: true }).click();
  const connection = page.getByRole("region", { name: "YouTube connection" });
  const state = await page.evaluate(() => window.desktop.getYouTube());
  if (state.ok && state.value.configured)
    await expect(
      connection.getByRole("button", { name: "Connect YouTube", exact: true }),
    ).toBeVisible();
  const guide = connection.locator("details.google-setup");
  if (!(await guide.evaluate((node) => (node as HTMLDetailsElement).open)))
    await guide.locator("summary").click();
  await app.evaluate(({ shell }) => {
    const calls: string[] = [];
    (globalThis as unknown as { setupURLs: string[] }).setupURLs = calls;
    shell.openExternal = async (url) => {
      calls.push(url);
    };
  });
  const link = guide.getByRole("link", { name: /Enable YouTube Data API v3/ });
  await expect(link).toHaveAttribute(
    "href",
    "https://console.cloud.google.com/apis/library/youtube.googleapis.com",
  );
  await expect(link.locator("code")).toHaveText(
    "https://console.cloud.google.com/apis/library/youtube.googleapis.com",
  );
  await link.click();
  await guide
    .getByRole("link", { name: /Create a Desktop app OAuth client/ })
    .click();
  expect(
    await app.evaluate(
      () => (globalThis as unknown as { setupURLs: string[] }).setupURLs,
    ),
  ).toEqual([
    "https://console.cloud.google.com/apis/library/youtube.googleapis.com",
    "https://console.cloud.google.com/auth/clients",
  ]);
  const rejected = await page.evaluate(() =>
    window.desktop.openGoogleSetup({
      page: "https://untrusted.example" as never,
    }),
  );
  expect(rejected.ok).toBe(false);
  expect(
    (
      await app.evaluate(
        () => (globalThis as unknown as { setupURLs: string[] }).setupURLs,
      )
    ).length,
  ).toBe(2);
  await page.screenshot({ path: "test-results/google-setup.png" });
});

test("tracks official YouTube changes per channel without guessing dates", async () => {
  await create("Mad Mallards Adventures");
  await page.getByRole("button", { name: "YouTube changes" }).click();
  const tracker = page.getByRole("region", { name: "YouTube change tracker" });
  await expect(tracker.getByText(/no rumors, automatic eligibility claims or guessed dates/i)).toBeVisible();
  await expect(tracker.getByText(/No changes in this view/)).toBeVisible();
  await tracker.getByRole("button", { name: "Add verified-source change" }).click();
  await tracker.getByLabel("Category").selectOption("monetization");
  await tracker.getByLabel("Title").fill("Example eligibility guidance");
  await tracker.getByLabel("Official source URL").fill("https://support.google.com/youtube/answer/72851");
  await tracker.getByLabel("What changed?").fill("Fixture only; verify the official page before using.");
  await tracker.getByLabel(/Why does it matter for/).fill("Eligibility requirements may affect publishing plans.");
  await tracker.getByLabel("Required action").fill("Read official documentation and verify applicability.");
  await tracker.locator("#youtube-change-verification").selectOption("unverified");
  await tracker.getByLabel("Workflow status").selectOption("verify");
  await tracker.getByRole("button", { name: "Save change" }).click();
  await tracker.getByLabel("View").selectOption("verify");
  await expect(tracker.getByRole("heading", { name: "Example eligibility guidance" })).toBeVisible();
  await expect(tracker.getByText(/Published: Unknown/)).toBeVisible();
  await expect(tracker.getByText(/Effective: Unknown/)).toBeVisible();
  await app.close();
  await launch();
  await page.getByRole("button", { name: "YouTube changes" }).click();
  await page.getByLabel("View").selectOption("verify");
  await expect(page.getByRole("heading", { name: "Example eligibility guidance" })).toBeVisible();
  await page.getByRole("button", { name: "Add channel", exact: true }).click();
  const modal = page.getByRole("dialog");
  await modal.getByLabel("Channel name").fill("Second channel");
  await modal.getByRole("button", { name: "Add channel", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Example eligibility guidance" })).not.toBeVisible();
});

test("agent access stays off until allowed, and a key can suggest but not publish", async () => {
  await app.close();
  process.env.CREATOR_DESK_AGENT_PORT = "47931";
  try { await launch(); } finally { delete process.env.CREATOR_DESK_AGENT_PORT; }
  await create("Agent channel");
  const address = "http://127.0.0.1:47931";
  await expect(fetch(`${address}/v1/tools`)).rejects.toThrow();
  await page.getByLabel("Settings", { exact: true }).click();
  const agents = page.getByRole("region", { name: "AI agents" });
  await agents.getByLabel(/Allow agents on this computer/).click();
  await expect(agents.getByText(`${address}/mcp`)).toBeVisible();
  await agents.getByLabel("Agent name").fill("Priya");
  await agents.getByLabel("Allowed to").selectOption("suggest");
  await agents.getByRole("button", { name: "Create key for Agent channel" }).click();
  const key = await agents.locator(".agent-key > code").innerText();
  const call = async (tool: string, body: unknown) => {
    const response = await fetch(`${address}/v1/tools/${tool}`, {
      method: "POST", headers: { Authorization: `Bearer ${key}` }, body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  expect((await call("propose_idea", { title: "Five hitch myths" })).status).toBe(200);
  expect((await call("publish_video", {})).status).toBe(404);
  await agents.getByRole("button", { name: "Done" }).click();
  await expect(agents.getByText(key)).toHaveCount(0);
  await agents.getByText(/^Activity/).click();
  await expect(agents.getByRole("cell", { name: "propose_idea" })).toBeVisible({ timeout: 15_000 });
  await agents.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/agent-access.png" });
  await page.getByRole("button", { name: "Projects", exact: true }).click();
  await expect(page.getByText("Five hitch myths").first()).toBeVisible();
  await page.getByLabel("Settings", { exact: true }).click();
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  const card = page.getByRole("region", { name: "Since you last looked" });
  await expect(card.getByText("1 proposal from your agents")).toBeVisible();
  await expect(card.getByText("Idea from Priya")).toBeVisible();
  await page.screenshot({ path: "test-results/catch-up.png" });
  await card.getByRole("button", { name: "Open Projects" }).click();
  await expect(page.getByText("Five hitch myths").first()).toBeVisible();
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  await card.getByRole("button", { name: "Mark all as seen" }).click();
  await expect(card.getByText("You are caught up.")).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await agents.getByRole("button", { name: "Remove key for Priya" }).click();
  await expect(agents.getByRole("list", { name: "Agents with access" })).toHaveCount(0);
  expect((await call("list_ideas", {})).status).toBe(401);
  await agents.getByLabel(/Allow agents on this computer/).click();
  await expect(agents.getByText(`${address}/mcp`)).toHaveCount(0);
  await expect(fetch(`${address}/v1/tools`)).rejects.toThrow();
});
