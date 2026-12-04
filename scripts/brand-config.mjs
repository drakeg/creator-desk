import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const defaultBrand = Object.freeze({
  name: "Creator Desk",
  accent: "#235c4d",
  darkAccent: "#aacdb3",
});

/** A build-time publisher choice, not a user-editable remote setting. */
export function validateBrand(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some(key => !["name", "accent", "darkAccent"].includes(key)))
    throw new Error("Brand configuration must contain only name, accent and darkAccent.");
  const { name, accent, darkAccent } = value;
  if (typeof name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9 .&'_-]{1,59}$/.test(name) ||
      name.trim() !== name)
    throw new Error("Brand name must contain 2–60 permitted printable characters.");
  for (const color of [accent, darkAccent]) {
    if (typeof color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(color))
      throw new Error("Brand colors must be 6-digit hexadecimal values.");
  }
  return { name, accent, darkAccent };
}
export function loadBrand(configPath = process.env.CREATOR_DESK_BRAND_FILE) {
  if (!configPath) return { ...defaultBrand };
  let raw;
  try {
    raw = readFileSync(resolve(configPath), "utf8");
  } catch {
    throw new Error("Brand configuration file could not be read.");
  }
  if (raw.length > 4096) throw new Error("Brand configuration file is too large.");
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch { throw new Error("Brand configuration must be valid JSON."); }
  return validateBrand(parsed);
}
