import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vitest/config";
import { maizzleAlias } from "./build/maizzle-alias";

// vue() is required so vitest's Vite transform pipeline can load .vue SFCs
// imported by test/render.test.ts (the brief's version omitted this and the
// suite fails with "Install @vitejs/plugin-vue to handle .vue files" — see
// task-1-report.md). @vitejs/plugin-vue is already a pinned devDependency.
export default defineConfig({
  plugins: [vue()],
  resolve: { alias: maizzleAlias },
  test: { environment: "node" },
});
