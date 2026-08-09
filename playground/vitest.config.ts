import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vitest/config";
// Explicit .ts extension: Vite warns that extensionless relative imports in a
// config file break under `configLoader: 'native'`, which is planned to become
// the default.
import { maizzleAlias } from "./build/maizzle-alias.ts";

const require = createRequire(import.meta.url);

// Mirrors nuxt.config.ts's `nitro.virtual["#email-css"]` so the pipeline sees
// the same two strings under vitest as it does inside the Worker. Read at
// config time and inlined, exactly as the Nitro virtual module does.
const tailwindIndexCss = readFileSync(require.resolve("tailwindcss/index.css"), "utf8");
const themeCss = readFileSync(new URL("./server/assets/theme.css", import.meta.url), "utf8");

// vue() is required so vitest's Vite transform pipeline can load .vue SFCs
// imported by test/render.test.ts (the brief's version omitted this and the
// suite fails with "Install @vitejs/plugin-vue to handle .vue files" — see
// task-1-report.md). @vitejs/plugin-vue is already a pinned devDependency.
export default defineConfig({
  plugins: [
    vue(),
    {
      name: "email-css-virtual",
      resolveId: (id: string) => (id === "#email-css" ? "\0email-css" : null),
      load: (id: string) =>
        id === "\0email-css"
          ? [
              `export const tailwindIndexCss = ${JSON.stringify(tailwindIndexCss)};`,
              `export const themeCss = ${JSON.stringify(themeCss)};`,
            ].join("\n")
          : null,
    },
  ],
  resolve: { alias: maizzleAlias },
  test: { environment: "node" },
});
