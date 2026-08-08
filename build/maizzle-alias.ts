import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Resolves to <pkg>/dist/index.js — transformers and plugins are its siblings.
// NOTE: @maizzle/framework@6.0.13's exports map only declares an "import"
// condition (no "require"), so `createRequire(...).resolve(...)` throws
// ERR_PACKAGE_PATH_NOT_EXPORTED. `import.meta.resolve` uses ESM resolution
// (the "import" condition) and resolves correctly; see task-1-report.md.
const dist = dirname(fileURLToPath(import.meta.resolve("@maizzle/framework")));

export const maizzleAlias: Record<string, string> = {
  "#maizzle/attributeToStyle": join(dist, "transformers/attributeToStyle.js"),
  "#maizzle/inlineCss": join(dist, "transformers/inlineCss.js"),
  "#maizzle/sixHex": join(dist, "transformers/sixHex.js"),
  "#maizzle/resolveProps": join(dist, "plugins/postcss/resolveProps.js"),
  "#maizzle/pruneVars": join(dist, "plugins/postcss/pruneVars.js"),
};
