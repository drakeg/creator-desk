import { afterEach, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, checkDatabase } from "../../src/main/storage/store";
import { Backups } from "../../src/main/storage/backups";
import { CredentialVault } from "../../src/main/credentials";
import { YouTube } from "../../src/main/youtube/service";
import { SCOPES } from "../../src/main/youtube/oauth";
import type { Transport } from "../../src/main/youtube/http";
import { fetchAudience, readAudience, saveAudience } from "../../src/main/youtube/audience";
import {
  ageLabel, audienceData, audienceLabel, countryLabel, demographicGrid, volumeShares,
  type AudienceData,
} from "../../src/shared/audience";

const channelId = "UC1234567890123456789012";
const query = { channelId, startDate: "2026-11-01", endDate: "2026-11-30" };
const reports: Record<string, unknown[][]> = {
  "": [[100, 500]],
  country: [["US", 60, 300], ["ZZ", 10, 20]],
  deviceType: [["TV", 70, 400]],
  subscribedStatus: [["SUBSCRIBED", 30, 200]],
  "ageGroup,gender": [["age65-", "male", 55.5]],
};
const respond = (data = reports): Transport => async (raw) => {
  const params = new URL(raw).searchParams;
  const dimensions = params.get("dimensions") ?? "";
  const names = [...(dimensions ? dimensions.split(",") : []), ...params.get("metrics")!.split(",")];
  const start = Number(params.get("startIndex") ?? 1) - 1;
  return Response.json({
    columnHeaders: names.map((name) => ({ name })),
    rows: data[dimensions]?.slice(start, start + 200),
  });
};
const signal = new AbortController().signal;
const stores: Store[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) {
    store.close();
    rmSync(store.root, { recursive: true, force: true });
  }
});
function setup(transport: Transport = respond()) {
  const store = new Store(mkdtempSync(join(tmpdir(), "audience-")));
  stores.push(store);
  const workspace = store.create({ name: "One" });
  const vault = new CredentialVault(store.root, {
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from(value),
    decryptString: (value) => value.toString(),
  });
  vault.set(`youtube-${workspace.id}`, JSON.stringify({
    client: { client_id: "test.apps.googleusercontent.com", client_secret: "fixture" },
    tokens: { access_token: "fixture", refresh_token: "fixture", expiresAt: Date.now() + 3600000, scopes: SCOPES },
  }));
  store.db.prepare("INSERT INTO settings(key,value) VALUES(?,?)").run(`youtube-snapshot-${workspace.id}`,
    JSON.stringify({ id: channelId, title: "Owned", views: 10, subscribers: 2, videos: 1, syncedAt: "2026-12-01T12:00:00.000Z" }));
  return { store, workspace, youtube: new YouTube(store, vault, async () => {}, transport) };
}

it("requests each breakdown separately and pages through every country", async () => {
  const country = Array.from({ length: 230 }, (_, n) => [`C${n}`, n, n]);
  const seen: string[] = [];
  const transport: Transport = (url, init) => {
    const params = new URL(url).searchParams;
    seen.push(`${params.get("dimensions") ?? "total"}:${params.get("startIndex") ?? "-"}`);
    expect(params.get("ids")).toBe(`channel==${channelId}`);
    return respond({ ...reports, country })(url, init);
  };
  const data = await fetchAudience("token", query, transport, signal);
  expect(data.countries).toHaveLength(230);
  expect(data.total).toEqual({ views: 100, minutes: 500 });
  expect(seen).toEqual(["total:-", "country:1", "country:201", "deviceType:1", "subscribedStatus:1", "ageGroup,gender:1"]);
});
it("keeps missing reports empty and rejects malformed ones", async () => {
  expect(await fetchAudience("token", query, respond({}), signal))
    .toEqual({ total: null, countries: [], devices: [], subscribed: [], demographics: [] });
  const malformed: Record<string, unknown[][]>[] = [
    { country: [["US", -1, 1]] }, { country: [["US", 1, 1], ["US", 2, 2]] },
    { country: [["US", "1", 1]] }, { "ageGroup,gender": [["age18-24", "male", 140]] },
  ];
  for (const bad of malformed) await expect(fetchAudience("token", query, respond({ ...reports, ...bad }), signal)).rejects.toThrow(/invalid audience/);
  const wrongColumns: Transport = async () => Response.json({ columnHeaders: [{ name: "views" }, { name: "likes" }] });
  await expect(fetchAudience("token", query, wrongColumns, signal)).rejects.toThrow(/invalid audience/);
});
it("states shares against listed views and never turns withheld groups into zero", () => {
  const shares = volumeShares([["CA", 25, 1], ["US", 75, 2]]);
  expect(shares).toMatchObject({ views: 100, rows: [{ code: "US", share: 0.75 }, { code: "CA", share: 0.25 }] });
  expect(volumeShares([["US", 0, 0]]).rows[0]?.share).toBeNull();
  const grid = demographicGrid([["age65-", "male", 40], ["age18-24", "female", 20], ["age18-24", "other_value", 1]]);
  expect(grid.genders).toEqual(["female", "male", "other_value"]);
  expect(grid.ages).toEqual([
    { age: "age18-24", values: [20, null, 1] }, { age: "age65-", values: [null, 40, null] },
  ]);
  expect(grid.returned).toBe(61);
  expect([ageLabel("age65-"), ageLabel("age18-24"), countryLabel("US", "en"), countryLabel("ZZ"), audienceLabel("NEW_KIND")])
    .toEqual(["65+", "18–24", "United States", "Unknown country", "NEW_KIND"]);
});
it("saves per channel and date, survives failures and stays isolated", async () => {
  let broken = false;
  const { store, youtube } = setup((url, init) => broken ? Promise.reject(new Error("offline")) : respond()(url, init));
  expect(youtube.audience(query)).toBeNull();
  const saved = await youtube.syncAudience(query);
  expect(JSON.stringify(saved)).not.toContain("fixture");
  broken = true;
  await expect(youtube.syncAudience(query)).rejects.toThrow();
  expect(youtube.audience(query)).toEqual(saved);
  expect(youtube.audience({ ...query, endDate: "2026-11-29" })).toBeNull();
  expect(() => youtube.audience({ ...query, channelId: `UC${"b".repeat(22)}` })).toThrow();
  store.create({ name: "Two" });
  expect(() => youtube.audience(query)).toThrow();
});
it("discards a cancelled refresh and allows another", async () => {
  let cancel = () => {};
  const { youtube } = setup((url, init) => { cancel(); return respond()(url, init); });
  cancel = () => { youtube.cancelAudience(); };
  await expect(youtube.syncAudience(query)).rejects.toThrow(/refresh stopped/);
  expect(youtube.audience(query)).toBeNull();
  cancel = () => {};
  expect((await youtube.syncAudience(query)).data.total?.views).toBe(100);
});
it("keeps the 12 newest ranges, fits a full country list, and validates backups", async () => {
  const { store, workspace } = setup();
  const data: AudienceData = audienceData.parse({
    total: { views: 1, minutes: 1 }, devices: [], subscribed: [], demographics: [],
    countries: Array.from({ length: 250 }, (_, n) => [`C${n}`, 123456789, 1234567890]),
  });
  const range = (n: number) => ({ ...query, startDate: `2026-11-${String(n).padStart(2, "0")}` });
  for (let n = 1; n <= 13; n++) saveAudience(store, workspace.id, range(n), data, new Date(Date.UTC(2026, 11, n)));
  expect(readAudience(store, workspace.id, range(1))).toBeNull();
  const newest = readAudience(store, workspace.id, range(13))!;
  expect(checkDatabase(store.db)).toHaveLength(1);
  const backups = new Backups(store);
  const path = join(store.root, "audience.creatorbackup");
  await backups.export(path);
  store.db.exec("DELETE FROM settings WHERE key LIKE 'audience:%'");
  await backups.restore(backups.inspect(path).previewId);
  expect(readAudience(store, workspace.id, range(13))).toEqual(newest);
  store.db.prepare("UPDATE settings SET value=? WHERE key LIKE ?")
    .run(JSON.stringify({ ...newest, fetchedAt: "yesterday" }), "audience:%2026-11-13:%");
  expect(() => checkDatabase(store.db)).toThrow(/audience history is invalid/);
});
