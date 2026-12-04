import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultBrand, loadBrand, validateBrand } from "../../scripts/brand-config.mjs";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots.length = 0;
});
describe("publisher branding configuration", () => {
  it("defaults to the existing Creator Desk identity", () => {
    expect(loadBrand("")).toEqual(defaultBrand);
  });
  it("accepts only a complete, safe palette and product name", () => {
    const example = { name: "Acme Creator Suite", accent: "#235c4d", darkAccent: "#aacdb3" };
    expect(validateBrand(example)).toEqual(example);
    for (const invalid of [
      { ...example, name: "../Bad" },
      { ...example, name: "<img>" },
      { ...example, accent: "url(https://example.com)" },
      { ...example, darkAccent: "#fff" },
      { ...example, extra: "ignored" },
      { ...example, name: "" },
    ]) expect(() => validateBrand(invalid)).toThrow();
  });
  it("reads an explicit configuration without sensitive file contents in errors", () => {
    const root = mkdtempSync(join(tmpdir(), "brand-"));
    roots.push(root);
    const file = join(root, "brand.json");
    const example = { name: "Client Studio", accent: "#336699", darkAccent: "#99bbdd" };
    writeFileSync(file, JSON.stringify(example));
    expect(loadBrand(file)).toEqual(example);
    writeFileSync(file, "{PRIVATE_TOKEN");
    expect(() => loadBrand(file)).toThrow("valid JSON");
  });
});
