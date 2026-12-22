// Electron tooling currently imports plist 3 as a default ESM export, while
// security-patched plist 5 exposes named parse/build functions only.
// The install uses --ignore-scripts; this narrow, idempotent compatibility
// update runs during our reviewed bootstrap rather than any dependency hook.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const importBefore = "import plist from 'plist';";
const importAfter = "import * as plist from 'plist';";
const relativeFiles = [
  "@electron/universal/dist/index.js",
  "@electron/osx-sign/dist/util-entitlements.js",
  "@electron/osx-sign/dist/pkg-utils/pkg.js",
  "@electron/osx-sign/dist/sign.js",
  "@electron/osx-sign/dist/util-provisioning-profiles.js",
  "@electron/packager/dist/icon-composer.js",
  "@electron/packager/dist/mac.js",
];

export function patchPlistCompatibility(root = process.cwd()) {
  const lock = JSON.parse(readFileSync(resolve(root, "package-lock.json"), "utf8"));
  const plist = lock.packages["node_modules/plist"];
  if (!plist || Number(plist.version.split(".")[0]) < 5) return 0;
  let changed = 0;
  for (const relative of relativeFiles) {
    const file = resolve(root, "node_modules", relative);
    if (!existsSync(file)) {
      throw new Error(`Expected Electron tooling file is missing: ${relative}`);
    }
    const source = readFileSync(file, "utf8");
    if (source.includes(importAfter)) continue;
    if (!source.includes(importBefore)) {
      throw new Error(`Review required: Electron tooling plist import changed in ${relative}`);
    }
    writeFileSync(file, source.replace(importBefore, importAfter));
    changed++;
  }
  return changed;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`Adjusted ${patchPlistCompatibility()} Electron tooling plist imports.`);
}
