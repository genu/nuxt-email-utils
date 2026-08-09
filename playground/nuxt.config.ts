import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vue from "@vitejs/plugin-vue";
import { maizzleAlias } from "./build/maizzle-alias";

const require = createRequire(import.meta.url);

// Read at build time, ship as strings. Tailwind compiles them at runtime —
// there is no filesystem inside a Worker.
const tailwindIndexCss = readFileSync(require.resolve("tailwindcss/index.css"), "utf8");
const themeCss = readFileSync(new URL("./server/assets/theme.css", import.meta.url), "utf8");

export default defineNuxtConfig({
  compatibilityDate: "2025-07-15",
  nitro: {
    preset: "cloudflare-pages",
    // Without this: RollupError "you need plugins to import files that are not JavaScript"
    rollupConfig: {
      plugins: [vue({ include: [/\.vue$/] })],
    },
    alias: maizzleAlias,
    virtual: {
      "#email-css": [
        `export const tailwindIndexCss = ${JSON.stringify(tailwindIndexCss)};`,
        `export const themeCss = ${JSON.stringify(themeCss)};`,
      ].join("\n"),
    },
  },
});
