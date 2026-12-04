import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { loadBrand } from "./scripts/brand-config.mjs";
export default defineConfig({
  define: { __CREATOR_DESK_BRAND__: JSON.stringify(loadBrand()) },
  root: "src/renderer",
  base: "./",
  plugins: [react()],
  build: { outDir: "../../dist/renderer", emptyOutDir: true },
});
