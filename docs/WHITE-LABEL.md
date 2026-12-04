# White-label readiness — phase 1

Creator Desk is evolving toward customer-branded distributions. **This initial feature is not a complete white-label installer.**

## Build-time interface branding

Publishers can provide a local JSON file with the exact following keys:

```json
{
  "name": "Acme Creator Suite",
  "accent": "#235c4d",
  "darkAccent": "#aacdb3"
}
```

Set `CREATOR_DESK_BRAND_FILE` to the absolute or relative path of this file when running `npm run build`. It updates the sidebar product name, document title, light/dark accent colors and Electron's displayed application name. With no file, **Creator Desk** retains its existing name and colors. Configuration is validated before use; filenames, URLs, HTML, CSS expressions and arbitrary JSON keys are not accepted.

The branding is a **publisher build option**, not a per-workspace GUI setting, and changing it requires rebuilding. No credentials belong in the brand JSON. Google sign-in / consent branding and publishing credentials are **not** controlled by this file.

## Not yet white-label

Installer names, executable paths, Windows installer metadata, desktop icons, bundle ID, update identity, backup labels, some app copy, signed releases, and license/notice presentation still refer to Creator Desk. **Do not advertise or ship this as a fully white-labeled distribution yet.** A later slice must migrate release-policy, installation, signing and platform verification together.

This repo is MIT licensed; retain the source copyright/license notice in redistributed copies and audit the licenses and trademarks of every bundled third-party tool. A customer-specific Google OAuth app and publisher code-signing identity may be necessary. Do not reuse the Mad Mallard publisher's authorization or signing identity for third-party-branded builds.

## Acceptance gates for full white-label releases

1. Customer-selected product name, palette, logo, application icons and support identity visible consistently.
2. Distinct, stable per-publisher bundle ID, executable, installer filename, upgrade/uninstall paths and isolated application data.
3. Cross-platform installed-app, upgrade, uninstall, backup/restore and branded asset tests.
4. Per-publisher OAuth consent and signed/notarized distribution, with bundled license notices.
5. No accidental leakage of Creator Desk/Mad Mallard naming into customer-facing screens except mandatory legal attributions.
