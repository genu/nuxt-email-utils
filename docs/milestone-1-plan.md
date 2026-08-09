# nuxt-email-utils Milestone 1 — Pipeline Spike Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prove a Vue SFC can become compliant, inlined HTML email plus a plaintext part entirely inside a Cloudflare Worker, and measure what it costs.

**Architecture:** Build time compiles SFCs (Workers ban `eval`, so this stage is forced there) and bundles CSS sources as strings. Runtime does everything else on the edge: Vue SSR → Tailwind compile → postcss lowering (`var()` resolution, oklch→hex) → Maizzle transformers → CSS inlining → plaintext. Every heavy piece is an existing MIT dependency; this spike is the wiring.

**Tech Stack:** Nuxt 4 / Nitro (`cloudflare-pages` preset), `vue/server-renderer`, `tailwindcss@4` core, `postcss`, `culori`, `@maizzle/framework` transformers and postcss plugins via deep import, `html-to-text`, `vitest`, `wrangler`.

## Global Constraints

- **Only `wrangler pages dev` counts as verification.** Node-dev passes prove nothing — `lightningcss` passes the build and fails only at runtime. Inferring Workers behaviour from Node was wrong three separate times during discovery.
- **Never import `@maizzle/framework`'s transformer barrel** (`transformers/index.js`). It statically imports the Tailwind transformer, dragging `oxfmt`→`@prettier/plugin-hermes`, `@tailwindcss/oxide` (.node), `lightningcss` (.node), and `browserslist` calling `require.resolve`. Deep-import individual files only.
- **Never import `@maizzle/framework`'s `render()`** — it calls `createServer` from `vite` and `writeFileSync`.
- **All Maizzle imports go through the `#maizzle/*` alias** and are consumed only by `transform.ts` and `lower.ts`. No other file imports Maizzle. This is the adapter boundary that makes vendoring a one-file change.
- **Pin every dependency exactly** (no `^`, no `~`). `@maizzle/framework` is pinned to `6.0.13` because we depend on `dist/` internals that can move on any patch release.
- **No `eval` or `new Function` in the runtime dependency tree.** Confirmed clean for `tailwindcss@4.3.3`; re-check when deps move.
- **Stay small.** The module is integration, not invention. If a step needs a CSS parser, a Tailwind implementation, or a template language, stop — that is a signal to narrow the feature, not widen the module.
- **Do not strip `class` attributes.** `@media` rules match on classes; removing them breaks responsive email. This is why `removeAttributes` is deliberately absent from the chain.

## Location decision (confirm before Task 1)

The spike lives at `spike/email-pipeline/` inside this repo — a self-contained Nuxt app with its own `package.json`, not linked to StoneGavel's. It needs a real `cloudflare-pages` build and `wrangler pages dev`, so it must be a full app; it is disposable and gets deleted or extracted wholesale at Milestone 2.

`pnpm-workspace.yaml` here declares only `allowBuilds` and no `packages:` field, so this is not a multi-package workspace and the spike deliberately does not try to become one.

**If you would rather this live in a separate repo, say so before Task 1** — every path in this plan changes.

## Findings that reshaped this plan

Discovered while writing it; these are not in the spec yet and the spec needs updating to match.

1. **Tailwind v4.3.3's default theme is 286 `oklch()` declarations** — every default color — plus two `color-mix()`. `oklch()` has essentially no email-client support. Compiled straight through, the email has no colors. `lightningcss` is what lowers this, and it is a native binary that cannot run on Workers. **Tailwind core compiling on the edge and its output being email-safe are two different claims**, and only the first was verified during discovery. Task 3 exists entirely because of this.
2. **Tailwind v4 output is heavily `var()`-based**, and Outlook does not support CSS custom properties. Maizzle solves this with its own postcss plugin, `resolveProps`.
3. **`resolveProps.js`, `pruneVars.js`, and `tailwindCleanup.js` have zero external imports** — plain postcss AST plugins, and `postcss` itself is pure JS. So both problems above are solved by dependency, not invention.
4. **`tailwindcss@4.3.3/index.css` contains no `@import` statements** — it is self-contained (29,786 bytes). `loadStylesheet` therefore needs to resolve exactly one id and never recurse, which makes open question 1 far cheaper than the spec assumed.

## File Structure

```
spike/email-pipeline/
├── package.json                     exact-pinned deps, scripts
├── nuxt.config.ts                   plugin-vue into nitro rollup; #maizzle/* aliases; #email-css virtual
├── vitest.config.ts                 same #maizzle/* aliases so unit tests resolve
├── build/maizzle-alias.ts           single source of truth for deep-import paths
├── types/maizzle.d.ts               ambient declarations for #maizzle/*
├── scripts/verify-workerd.sh        build → wrangler → curl → assert
├── app/app.vue                      minimal; Nuxt requires an app entry
├── server/
│   ├── assets/theme.css             @import "tailwindcss" + project @theme
│   ├── emails/Report.vue            test template: v-for, conditional class, responsive variant
│   ├── api/render.get.ts            renders Report.vue; the workerd verification surface
│   └── utils/email/
│       ├── render.ts                Vue SSR + hydration-marker removal
│       ├── tailwind.ts              candidate extraction + Tailwind compile
│       ├── lower.ts                 postcss var() resolution + oklch→hex
│       ├── transform.ts             Maizzle transformer chain + CSS injection
│       ├── plaintext.ts             HTML → text
│       └── index.ts                 renderEmail() orchestrator + memoization
└── test/
    ├── render.test.ts
    ├── tailwind.test.ts
    ├── lower.test.ts
    ├── transform.test.ts
    ├── plaintext.test.ts
    └── pipeline.test.ts
```

Each `server/utils/email/*.ts` is one pipeline stage with one responsibility, so the whole runtime reads top to bottom in `index.ts`.

---

### Task 1: Scaffold + Vue SFC renders in workerd

Establishes the app, the build unlock, and the first pipeline stage. Nothing later can be verified without this.

**Files:**
- Create: `spike/email-pipeline/package.json`
- Create: `spike/email-pipeline/nuxt.config.ts`
- Create: `spike/email-pipeline/vitest.config.ts`
- Create: `spike/email-pipeline/build/maizzle-alias.ts`
- Create: `spike/email-pipeline/types/maizzle.d.ts`
- Create: `spike/email-pipeline/app/app.vue`
- Create: `spike/email-pipeline/server/assets/theme.css`
- Create: `spike/email-pipeline/server/emails/Report.vue`
- Create: `spike/email-pipeline/server/utils/email/render.ts`
- Create: `spike/email-pipeline/server/api/render.get.ts`
- Test: `spike/email-pipeline/test/render.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `renderTemplate(component: Component, props: Record<string, unknown>): Promise<string>` and `stripVueMarkers(html: string): string` from `server/utils/email/render.ts`. `maizzleAlias: Record<string, string>` from `build/maizzle-alias.ts`.

- [ ] **Step 1: Create the app skeleton and config**

`spike/email-pipeline/package.json`:

```json
{
  "name": "email-pipeline-spike",
  "private": true,
  "type": "module",
  "scripts": {
    "build": "nuxt build",
    "dev": "nuxt dev",
    "postinstall": "nuxt prepare",
    "test": "vitest run",
    "verify:workerd": "bash scripts/verify-workerd.sh"
  },
  "dependencies": {
    "@maizzle/framework": "6.0.13",
    "culori": "4.0.2",
    "html-to-text": "10.0.0",
    "nuxt": "4.5.2",
    "postcss": "8.5.6",
    "tailwindcss": "4.3.3",
    "vue": "3.5.41"
  },
  "devDependencies": {
    "@vitejs/plugin-vue": "6.0.8",
    "vitest": "4.1.10",
    "wrangler": "4.120.0"
  }
}
```

`spike/email-pipeline/build/maizzle-alias.ts` — deep-import paths resolved once. `@maizzle/framework`'s exports map is `{".": …}` only, so subpaths are not resolvable by specifier; we resolve the main entry and walk to its siblings:

```ts
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
// Resolves to <pkg>/dist/index.js — transformers and plugins are its siblings.
const dist = dirname(require.resolve("@maizzle/framework"));

export const maizzleAlias: Record<string, string> = {
  "#maizzle/attributeToStyle": join(dist, "transformers/attributeToStyle.js"),
  "#maizzle/inlineCss": join(dist, "transformers/inlineCss.js"),
  "#maizzle/sixHex": join(dist, "transformers/sixHex.js"),
  "#maizzle/resolveProps": join(dist, "plugins/postcss/resolveProps.js"),
  "#maizzle/pruneVars": join(dist, "plugins/postcss/pruneVars.js"),
};
```

`spike/email-pipeline/types/maizzle.d.ts` — these files ship no usable types through the alias:

```ts
declare module "#maizzle/attributeToStyle" {
  export function attributeToStyle(html: string, attributes?: boolean | string[]): string;
}
declare module "#maizzle/inlineCss" {
  export function inlineCss(html: string, options?: Record<string, unknown>): string;
}
declare module "#maizzle/sixHex" {
  export function sixHex(html: string): string;
}
declare module "#maizzle/resolveProps" {
  const plugin: () => import("postcss").Plugin;
  export default plugin;
}
declare module "#maizzle/pruneVars" {
  const plugin: () => import("postcss").Plugin;
  export default plugin;
}
```

Both are factories — Maizzle calls them as `resolveProps_default()` / `pruneVars_default()`. `tailwindCleanup` is deliberately not wired: it takes a required config argument and Maizzle runs it in a separate postcss pass, so adopting it means reproducing config we do not have. `resolveProps` + `pruneVars` are what actually resolve `var()`.

`spike/email-pipeline/nuxt.config.ts`:

```ts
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
```

`spike/email-pipeline/vitest.config.ts`:

```ts
import { defineConfig } from "vitest/config";
import { maizzleAlias } from "./build/maizzle-alias";

export default defineConfig({
  resolve: { alias: maizzleAlias },
  test: { environment: "node" },
});
```

`spike/email-pipeline/app/app.vue`:

```vue
<template>
  <div>email-pipeline-spike</div>
</template>
```

`spike/email-pipeline/server/assets/theme.css` — the project theme. Kept minimal on purpose; Task 3 decides whether the oklch defaults survive or get overridden here:

```css
@import "tailwindcss";

@theme {
  --color-brand: #ad8a3b;
}
```

`spike/email-pipeline/server/emails/Report.vue` — exercises `v-for`, a conditional class, a custom theme token, and a responsive variant, because each stresses a different pipeline stage:

```vue
<script setup lang="ts">
interface Scenario {
  name: string;
  profit: number;
}

defineProps<{
  address: string;
  scenarios: Scenario[];
}>();
</script>

<template>
  <table class="w-full border-collapse">
    <tr>
      <td class="p-4 text-base text-brand md:text-lg">{{ address }}</td>
    </tr>
    <tr v-for="s in scenarios" :key="s.name">
      <td
        class="p-2 text-sm"
        :class="s.profit < 0 ? 'text-red-700' : 'text-slate-800'"
      >
        {{ s.name }}: {{ s.profit }}
      </td>
    </tr>
  </table>
</template>
```

- [ ] **Step 2: Write the failing test**

`spike/email-pipeline/test/render.test.ts`. Note the third test: Vue's fragment markers must go, but MSO conditional comments (`<!--[if mso]>`) are load-bearing in email and must survive. A regex written carelessly eats both.

```ts
import { describe, expect, it } from "vitest";
import { renderTemplate, stripVueMarkers } from "../server/utils/email/render";
import Report from "../server/emails/Report.vue";

describe("stripVueMarkers", () => {
  it("removes vue fragment markers", () => {
    expect(stripVueMarkers("<p>a</p><!--[--><p>b</p><!--]-->")).toBe("<p>a</p><p>b</p>");
  });

  it("removes empty comment anchors left by v-if", () => {
    expect(stripVueMarkers("<p>a</p><!---->")).toBe("<p>a</p>");
  });

  it("preserves MSO conditional comments", () => {
    const mso = '<!--[if mso]><td>outlook</td><![endif]-->';
    expect(stripVueMarkers(mso)).toBe(mso);
  });
});

describe("renderTemplate", () => {
  it("renders props and loops with no vue markers", async () => {
    const html = await renderTemplate(Report, {
      address: "412 Ellsworth Ave",
      scenarios: [
        { name: "Base", profit: 42150 },
        { name: "Stress", profit: -8300 },
      ],
    });

    expect(html).toContain("412 Ellsworth Ave");
    expect(html).toContain("Base: 42150");
    expect(html).toContain("Stress: -8300");
    expect(html).not.toContain("<!--[-->");
    expect(html).toContain("text-red-700");
    expect(html).toContain("text-slate-800");
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

```bash
cd spike/email-pipeline && pnpm install && pnpm vitest run test/render.test.ts
```

Expected: FAIL — cannot resolve `../server/utils/email/render`.

- [ ] **Step 4: Write minimal implementation**

`spike/email-pipeline/server/utils/email/render.ts`:

```ts
import { createSSRApp, type Component } from "vue";
import { renderToString } from "vue/server-renderer";

// Exactly Vue's own fragment/anchor markers. Deliberately NOT a general
// comment strip: `<!--[if mso]>` conditionals must survive to reach Outlook.
const VUE_MARKERS = /<!--\[-->|<!--\]-->|<!---->/g;

export function stripVueMarkers(html: string): string {
  return html.replace(VUE_MARKERS, "");
}

export async function renderTemplate(
  component: Component,
  props: Record<string, unknown>,
): Promise<string> {
  const html = await renderToString(createSSRApp(component, props));
  return stripVueMarkers(html);
}
```

- [ ] **Step 5: Run test to verify it passes**

```bash
cd spike/email-pipeline && pnpm vitest run test/render.test.ts
```

Expected: PASS, 4 tests.

- [ ] **Step 6: Add the workerd surface and verify the build**

`spike/email-pipeline/server/api/render.get.ts`:

```ts
import Report from "~~/server/emails/Report.vue";
import { renderTemplate } from "~~/server/utils/email/render";

export default defineEventHandler(async (event) => {
  const html = await renderTemplate(Report, {
    address: "412 Ellsworth Ave",
    scenarios: [
      { name: "Base", profit: 42150 },
      { name: "Conservative", profit: 11400 },
      { name: "Stress", profit: -8300 },
    ],
  });

  setHeader(event, "content-type", "text/html; charset=utf-8");
  return html;
});
```

```bash
cd spike/email-pipeline && pnpm build
```

Expected: build succeeds. If it fails with `you need plugins to import files that are not JavaScript`, the `nitro.rollupConfig.plugins` entry is missing or malformed.

- [ ] **Step 7: Verify in workerd**

```bash
cd spike/email-pipeline
npx wrangler pages dev dist --port 8788 &
curl -s --retry-connrefused --retry 20 --retry-delay 1 http://localhost:8788/api/render
kill %1
```

Expected: HTML containing `412 Ellsworth Ave`, three scenario rows, `class="..."` attributes intact, and no `<!--[-->`.

- [ ] **Step 8: Commit**

```bash
git add spike/email-pipeline
git commit -m "feat(spike): render vue SFC to html inside workerd"
```

---

### Task 2: Runtime Tailwind compilation

**Files:**
- Create: `spike/email-pipeline/server/utils/email/tailwind.ts`
- Test: `spike/email-pipeline/test/tailwind.test.ts`

**Interfaces:**
- Consumes: `renderTemplate` from Task 1 (tests only).
- Produces: `extractCandidates(html: string): string[]` (sorted, deduped) and `compileCss(opts: { themeCss: string; tailwindIndexCss: string; candidates: string[] }): Promise<string>`.

`compile()` takes `{ base, loadStylesheet }`; `loadStylesheet(id, base)` must return `{ path, base, content }`. Because `tailwindcss/index.css` contains no `@import` statements, it resolves exactly one id and never recurses.

- [ ] **Step 1: Write the failing test**

`spike/email-pipeline/test/tailwind.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { compileCss, extractCandidates } from "../server/utils/email/tailwind";

const require = createRequire(import.meta.url);
const tailwindIndexCss = readFileSync(require.resolve("tailwindcss/index.css"), "utf8");
const themeCss = readFileSync(new URL("../server/assets/theme.css", import.meta.url), "utf8");

describe("extractCandidates", () => {
  it("collects classes from every class attribute, deduped and sorted", () => {
    const html = '<p class="p-2 text-sm"></p><p class="text-sm p-4"></p>';
    expect(extractCandidates(html)).toEqual(["p-2", "p-4", "text-sm"]);
  });

  it("returns an empty array when there are no classes", () => {
    expect(extractCandidates("<p></p>")).toEqual([]);
  });
});

describe("compileCss", () => {
  it("emits rules for the candidates it is given", async () => {
    const css = await compileCss({
      themeCss,
      tailwindIndexCss,
      candidates: ["p-2", "text-red-700"],
    });

    expect(css).toContain(".p-2");
    expect(css).toContain(".text-red-700");
  });

  it("resolves the project @theme block", async () => {
    const css = await compileCss({
      themeCss,
      tailwindIndexCss,
      candidates: ["text-brand"],
    });

    expect(css).toContain(".text-brand");
    expect(css).toContain("#ad8a3b");
  });

  it("omits utilities that were not requested", async () => {
    const css = await compileCss({
      themeCss,
      tailwindIndexCss,
      candidates: ["p-2"],
    });

    expect(css).not.toContain(".text-red-700");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd spike/email-pipeline && pnpm vitest run test/tailwind.test.ts
```

Expected: FAIL — cannot resolve `../server/utils/email/tailwind`.

- [ ] **Step 3: Write minimal implementation**

`spike/email-pipeline/server/utils/email/tailwind.ts`:

```ts
import { compile } from "tailwindcss";

const CLASS_ATTR = /class="([^"]*)"/g;

export function extractCandidates(html: string): string[] {
  const found = new Set<string>();

  for (const match of html.matchAll(CLASS_ATTR)) {
    for (const candidate of match[1].split(/\s+/)) {
      if (candidate) found.add(candidate);
    }
  }

  // Sorted so the list doubles as a stable cache key in index.ts.
  return [...found].sort();
}

export interface CompileCssOptions {
  themeCss: string;
  tailwindIndexCss: string;
  candidates: string[];
}

export async function compileCss(options: CompileCssOptions): Promise<string> {
  const { themeCss, tailwindIndexCss, candidates } = options;

  const compiler = await compile(themeCss, {
    base: "/",
    // No filesystem in a Worker. tailwindcss/index.css has no @import of its
    // own, so this resolves one id and never recurses.
    async loadStylesheet(id: string, base: string) {
      if (id === "tailwindcss" || id === "tailwindcss/index.css") {
        return { path: "tailwindcss/index.css", base, content: tailwindIndexCss };
      }
      throw new Error(`[email-kit] cannot resolve stylesheet import: ${id}`);
    },
  });

  return compiler.build(candidates);
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd spike/email-pipeline && pnpm vitest run test/tailwind.test.ts
```

Expected: PASS, 5 tests.

If `compileCss` throws `cannot resolve stylesheet import`, log the `id` it received — that is the answer to spec open question 1, and it means `index.css` gained an `@import` in a newer Tailwind. Extend the map rather than removing the throw; a silent empty stylesheet is worse than a loud failure.

- [ ] **Step 5: Commit**

```bash
git add spike/email-pipeline/server/utils/email/tailwind.ts spike/email-pipeline/test/tailwind.test.ts
git commit -m "feat(spike): compile tailwind css at runtime from bundled sources"
```

---

### Task 3: Lower modern CSS to email-safe CSS

The task that decides whether this architecture is viable. Tailwind v4 emits `var()` references and `oklch()` colors; Outlook supports neither, and `lightningcss` (which normally lowers them) cannot run on Workers.

**Files:**
- Create: `spike/email-pipeline/server/utils/email/lower.ts`
- Test: `spike/email-pipeline/test/lower.test.ts`

**Interfaces:**
- Consumes: `compileCss` from Task 2 (tests only).
- Produces: `lowerCss(css: string): Promise<string>` and `lowerColors(css: string): string`.

- [ ] **Step 1: Write the failing test**

`spike/email-pipeline/test/lower.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { compileCss } from "../server/utils/email/tailwind";
import { lowerColors, lowerCss } from "../server/utils/email/lower";

const require = createRequire(import.meta.url);
const tailwindIndexCss = readFileSync(require.resolve("tailwindcss/index.css"), "utf8");
const themeCss = readFileSync(new URL("../server/assets/theme.css", import.meta.url), "utf8");

describe("lowerColors", () => {
  it("converts oklch to hex", () => {
    expect(lowerColors("a{color:oklch(50.5% 0.213 27.518)}")).toMatch(/a\{color:#[0-9a-f]{6}\}/);
  });

  it("leaves hex colors untouched", () => {
    expect(lowerColors("a{color:#ad8a3b}")).toBe("a{color:#ad8a3b}");
  });

  it("converts oklch with alpha to rgb so transparency survives", () => {
    expect(lowerColors("a{color:oklch(50.5% 0.213 27.518 / 0.5)}")).toContain("rgba(");
  });
});

describe("lowerCss", () => {
  it("leaves no var() references in output", async () => {
    const css = await lowerCss(
      await compileCss({ themeCss, tailwindIndexCss, candidates: ["text-red-700", "p-2"] }),
    );

    expect(css).not.toContain("var(--");
  });

  it("leaves no oklch() in output", async () => {
    const css = await lowerCss(
      await compileCss({ themeCss, tailwindIndexCss, candidates: ["text-red-700"] }),
    );

    expect(css).not.toContain("oklch(");
  });

  it("preserves the resolved color as a usable value", async () => {
    const css = await lowerCss(
      await compileCss({ themeCss, tailwindIndexCss, candidates: ["text-brand"] }),
    );

    expect(css).toContain("#ad8a3b");
  });

  it("preserves media queries", async () => {
    const css = await lowerCss(
      await compileCss({ themeCss, tailwindIndexCss, candidates: ["md:text-lg"] }),
    );

    expect(css).toContain("@media");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd spike/email-pipeline && pnpm vitest run test/lower.test.ts
```

Expected: FAIL — cannot resolve `../server/utils/email/lower`.

- [ ] **Step 3: Write minimal implementation**

`spike/email-pipeline/server/utils/email/lower.ts`. The postcss plugins come from Maizzle (`resolveProps` inlines custom properties, `pruneVars` drops the now-dead declarations, `tailwindCleanup` removes Tailwind-specific leftovers); all three have zero external imports. The color conversion is ours, because Maizzle delegates that to `lightningcss`.

```ts
import postcss from "postcss";
import { formatHex, formatRgb, parse as parseColor } from "culori";
import resolveProps from "#maizzle/resolveProps";
import pruneVars from "#maizzle/pruneVars";

// Matches oklch(...) including one level of nested parens, e.g. calc() inside.
const OKLCH = /\boklch\([^()]*(?:\([^()]*\)[^()]*)*\)/gi;

export function lowerColors(css: string): string {
  return css.replace(OKLCH, (match) => {
    const parsed = parseColor(match);
    if (!parsed) return match;

    // formatHex drops alpha, so anything translucent goes out as rgba().
    const alpha = parsed.alpha ?? 1;
    const lowered = alpha < 1 ? formatRgb(parsed) : formatHex(parsed);
    return lowered ?? match;
  });
}

export async function lowerCss(css: string): Promise<string> {
  const processed = await postcss([
    resolveProps(),
    pruneVars(),
  ]).process(css, { from: undefined });

  return lowerColors(processed.css);
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd spike/email-pipeline && pnpm vitest run test/lower.test.ts
```

Expected: PASS, 7 tests.

**If the `var()` or `oklch()` assertions fail, do not weaken the tests.** They encode the actual email-client requirement, and a passing suite with `var()` in the output is a false negative that would only surface at Milestone 3. Record what survived and why, then take one of these in order:

1. Check the plugins are invoked correctly — `resolveProps` may need options, and its default export may be the factory rather than the plugin.
2. Override the palette in `server/assets/theme.css` with hex `--color-*` tokens so oklch never enters the pipeline. Cheapest fix, and it aligns with constraining the design space for email.
3. Evaluate `lightningcss-wasm@1.33.0` (depends on `napi-wasm`; WASM, unverified on Workers).

Whichever you choose, write it into the spec — it is an architectural decision, not an implementation detail.

- [ ] **Step 5: Commit**

```bash
git add spike/email-pipeline/server/utils/email/lower.ts spike/email-pipeline/test/lower.test.ts
git commit -m "feat(spike): lower var() and oklch to email-safe css"
```

---

### Task 4: Maizzle transformer chain and CSS inlining

**Files:**
- Create: `spike/email-pipeline/server/utils/email/transform.ts`
- Test: `spike/email-pipeline/test/transform.test.ts`

**Interfaces:**
- Consumes: `compileCss` (Task 2), `lowerCss` (Task 3) — tests only.
- Produces: `applyTransforms(html: string, css: string): string`.

Chain order: inject CSS into `<style>` → `attributeToStyle` (`width="100%"` → `style="width:100%"`) → `inlineCss` (juice; leaves un-inlinable rules in `<style>`) → `sixHex` (`#fff` → `#ffffff`, which Outlook requires). `sixHex` runs last so it sees every style the earlier stages produced.

`addAttributes` and `removeAttributes` are deliberately excluded. `removeAttributes` risks stripping `class`, which `@media` rules match on; `addAttributes` is cosmetic. Both are Milestone 2 candidates.

- [ ] **Step 1: Write the failing test**

`spike/email-pipeline/test/transform.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { compileCss } from "../server/utils/email/tailwind";
import { lowerCss } from "../server/utils/email/lower";
import { applyTransforms } from "../server/utils/email/transform";

const require = createRequire(import.meta.url);
const tailwindIndexCss = readFileSync(require.resolve("tailwindcss/index.css"), "utf8");
const themeCss = readFileSync(new URL("../server/assets/theme.css", import.meta.url), "utf8");

async function cssFor(candidates: string[]): Promise<string> {
  return lowerCss(await compileCss({ themeCss, tailwindIndexCss, candidates }));
}

describe("applyTransforms", () => {
  it("inlines compiled css onto matching elements", async () => {
    const out = applyTransforms('<p class="p-2">x</p>', await cssFor(["p-2"]));
    expect(out).toMatch(/<p[^>]*style="[^"]*padding/);
  });

  it("converts presentational attributes to styles", async () => {
    const out = applyTransforms('<table width="100%"><tr><td>x</td></tr></table>', "");
    expect(out).toContain("width:100%");
  });

  it("expands three-digit hex to six", async () => {
    const out = applyTransforms('<p style="color:#fff">x</p>', "");
    expect(out).toContain("#ffffff");
  });

  it("keeps media queries in a style block instead of discarding them", async () => {
    const out = applyTransforms('<p class="md:text-lg">x</p>', await cssFor(["md:text-lg"]));
    expect(out).toContain("@media");
  });

  it("keeps class attributes so media query rules still match", async () => {
    const out = applyTransforms('<p class="md:text-lg">x</p>', await cssFor(["md:text-lg"]));
    expect(out).toContain('class="md:text-lg"');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd spike/email-pipeline && pnpm vitest run test/transform.test.ts
```

Expected: FAIL — cannot resolve `../server/utils/email/transform`.

- [ ] **Step 3: Write minimal implementation**

`spike/email-pipeline/server/utils/email/transform.ts` — the only file besides `lower.ts` that touches Maizzle:

```ts
import { attributeToStyle } from "#maizzle/attributeToStyle";
import { inlineCss } from "#maizzle/inlineCss";
import { sixHex } from "#maizzle/sixHex";

export function applyTransforms(html: string, css: string): string {
  const withStyles = css ? `<style>${css}</style>${html}` : html;

  let out = attributeToStyle(withStyles);
  out = inlineCss(out, {
    // Un-inlinable rules (@media, pseudo-classes) stay in <style> rather than
    // being dropped. This is the whole point — it is what nuxt-email-renderer
    // deletes, and why responsive email is impossible there.
    //
    // Do NOT add `removeStyleTags: false`: juice's default strips the <style>
    // block after inlining and puts only the preserved rules back. Disabling
    // it keeps the whole stylesheet alongside the inline copies, doubling
    // payload for no benefit and pushing toward Gmail's ~102KB clip point.
    preserveMediaQueries: true,
    preserveFontFaces: true,
  });
  out = sixHex(out);

  return out;
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd spike/email-pipeline && pnpm vitest run test/transform.test.ts
```

Expected: PASS, 5 tests.

If `inlineCss`'s option names differ, read `node_modules/@maizzle/framework/dist/transformers/inlineCss.js` — it wraps `juice`, so juice's option names apply. Do not guess.

- [ ] **Step 5: Commit**

```bash
git add spike/email-pipeline/server/utils/email/transform.ts spike/email-pipeline/test/transform.test.ts
git commit -m "feat(spike): chain maizzle transformers and inline css"
```

---

### Task 5: Plaintext part

A missing plaintext part hurts deliverability and accessibility; Rails generates it by file convention and Laravel derives it automatically. We derive it, with an override left for later.

**Files:**
- Create: `spike/email-pipeline/server/utils/email/plaintext.ts`
- Test: `spike/email-pipeline/test/plaintext.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `toPlaintext(html: string): string`.

- [ ] **Step 1: Write the failing test**

`spike/email-pipeline/test/plaintext.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { toPlaintext } from "../server/utils/email/plaintext";

describe("toPlaintext", () => {
  it("keeps visible text and drops tags", () => {
    expect(toPlaintext("<p>Base: 42150</p>")).toContain("Base: 42150");
    expect(toPlaintext("<p>Base: 42150</p>")).not.toContain("<p>");
  });

  it("drops style blocks entirely", () => {
    expect(toPlaintext("<style>.p-2{padding:8px}</style><p>hi</p>")).not.toContain("padding");
  });

  it("renders a link as text plus its url", () => {
    const text = toPlaintext('<a href="https://stonegavel.com">Open</a>');
    expect(text).toContain("Open");
    expect(text).toContain("https://stonegavel.com");
  });

  it("separates table rows onto their own lines", () => {
    const text = toPlaintext("<table><tr><td>Base</td></tr><tr><td>Stress</td></tr></table>");
    expect(text.split("\n").filter(Boolean).length).toBeGreaterThan(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd spike/email-pipeline && pnpm vitest run test/plaintext.test.ts
```

Expected: FAIL — cannot resolve `../server/utils/email/plaintext`.

- [ ] **Step 3: Write minimal implementation**

`spike/email-pipeline/server/utils/email/plaintext.ts`:

```ts
import { convert } from "html-to-text";

export function toPlaintext(html: string): string {
  return convert(html, {
    wordwrap: 80,
    selectors: [
      { selector: "style", format: "skip" },
      { selector: "img", format: "skip" },
      { selector: "table", format: "dataTable" },
    ],
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd spike/email-pipeline && pnpm vitest run test/plaintext.test.ts
```

Expected: PASS, 4 tests.

- [ ] **Step 5: Commit**

```bash
git add spike/email-pipeline/server/utils/email/plaintext.ts spike/email-pipeline/test/plaintext.test.ts
git commit -m "feat(spike): derive plaintext part from rendered html"
```

---

### Task 6: Orchestrator, memoization, and workerd verification

Composes the stages, adds the isolate-scope cache the spec calls for, and produces the measurements that answer spec open question 3.

**Files:**
- Create: `spike/email-pipeline/server/utils/email/index.ts`
- Create: `spike/email-pipeline/scripts/verify-workerd.sh`
- Modify: `spike/email-pipeline/server/api/render.get.ts`
- Test: `spike/email-pipeline/test/pipeline.test.ts`

**Interfaces:**
- Consumes: `renderTemplate` (Task 1), `extractCandidates`/`compileCss` (Task 2), `lowerCss` (Task 3), `applyTransforms` (Task 4), `toPlaintext` (Task 5).
- Produces: `renderEmail(component: Component, props: Record<string, unknown>): Promise<{ html: string; text: string }>`.

- [ ] **Step 1: Write the failing test**

`spike/email-pipeline/test/pipeline.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { renderEmail } from "../server/utils/email";
import Report from "../server/emails/Report.vue";

const PROPS = {
  address: "412 Ellsworth Ave",
  scenarios: [
    { name: "Base", profit: 42150 },
    { name: "Stress", profit: -8300 },
  ],
};

describe("renderEmail", () => {
  it("produces inlined html with no vue markers, var(), or oklch()", async () => {
    const { html } = await renderEmail(Report, PROPS);

    expect(html).toContain("412 Ellsworth Ave");
    expect(html).toMatch(/style="[^"]*padding/);
    expect(html).not.toContain("<!--[-->");
    expect(html).not.toContain("var(--");
    expect(html).not.toContain("oklch(");
  });

  it("produces a plaintext part carrying the same figures", async () => {
    const { text } = await renderEmail(Report, PROPS);

    expect(text).toContain("412 Ellsworth Ave");
    expect(text).toContain("Base: 42150");
    expect(text).not.toContain("<td");
  });

  it("is deterministic across calls", async () => {
    const a = await renderEmail(Report, PROPS);
    const b = await renderEmail(Report, PROPS);

    expect(a.html).toBe(b.html);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd spike/email-pipeline && pnpm vitest run test/pipeline.test.ts
```

Expected: FAIL — cannot resolve `../server/utils/email`.

- [ ] **Step 3: Write minimal implementation**

`spike/email-pipeline/server/utils/email/index.ts`:

```ts
import type { Component } from "vue";
import { themeCss, tailwindIndexCss } from "#email-css";
import { renderTemplate } from "./render";
import { compileCss, extractCandidates } from "./tailwind";
import { lowerCss } from "./lower";
import { applyTransforms } from "./transform";
import { toPlaintext } from "./plaintext";

export interface RenderedEmail {
  html: string;
  text: string;
}

// Module scope persists for the life of a Worker isolate, so steady-state
// traffic pays the Tailwind compile roughly once per isolate, not per send.
const cssCache = new Map<string, string>();

async function cssForCandidates(candidates: string[]): Promise<string> {
  const key = candidates.join(" ");
  const cached = cssCache.get(key);
  if (cached !== undefined) return cached;

  const css = await lowerCss(
    await compileCss({ themeCss, tailwindIndexCss, candidates }),
  );

  cssCache.set(key, css);
  return css;
}

export async function renderEmail(
  component: Component,
  props: Record<string, unknown>,
): Promise<RenderedEmail> {
  const rendered = await renderTemplate(component, props);
  const css = await cssForCandidates(extractCandidates(rendered));
  const html = applyTransforms(rendered, css);

  return { html, text: toPlaintext(html) };
}
```

For vitest, `#email-css` needs the same strings the Nitro virtual module provides. Add to `vitest.config.ts`:

```ts
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { defineConfig } from "vitest/config";
import { maizzleAlias } from "./build/maizzle-alias";

const require = createRequire(import.meta.url);
const tailwindIndexCss = readFileSync(require.resolve("tailwindcss/index.css"), "utf8");
const themeCss = readFileSync(new URL("./server/assets/theme.css", import.meta.url), "utf8");

export default defineConfig({
  plugins: [
    {
      name: "email-css-virtual",
      resolveId: (id) => (id === "#email-css" ? "\0email-css" : null),
      load: (id) =>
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
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd spike/email-pipeline && pnpm vitest run
```

Expected: PASS, all 28 tests across six files (4 render, 5 tailwind, 7 lower, 5 transform, 4 plaintext, 3 pipeline).

- [ ] **Step 5: Wire the route and add timings**

Replace `spike/email-pipeline/server/api/render.get.ts`:

```ts
import Report from "~~/server/emails/Report.vue";
import { renderEmail } from "~~/server/utils/email";

export default defineEventHandler(async (event) => {
  const props = {
    address: "412 Ellsworth Ave",
    scenarios: [
      { name: "Base", profit: 42150 },
      { name: "Conservative", profit: 11400 },
      { name: "Stress", profit: -8300 },
    ],
  };

  // First call in an isolate is uncached; the second measures the warm path.
  const coldStart = Date.now();
  const { html, text } = await renderEmail(Report, props);
  const cold = Date.now() - coldStart;

  const warmStart = Date.now();
  await renderEmail(Report, props);
  const warm = Date.now() - warmStart;

  if (getQuery(event).format === "text") {
    setHeader(event, "content-type", "text/plain; charset=utf-8");
    return text;
  }

  setHeader(event, "content-type", "text/html; charset=utf-8");
  setHeader(event, "x-render-ms", `cold=${cold};warm=${warm}`);
  return html;
});
```

- [ ] **Step 6: Add the workerd verification script**

`spike/email-pipeline/scripts/verify-workerd.sh`:

```bash
#!/usr/bin/env bash
# The only verification that counts. Node-dev passes prove nothing.
set -euo pipefail
cd "$(dirname "$0")/.."

pnpm build

npx wrangler pages dev dist --port 8788 > /tmp/email-spike-wrangler.log 2>&1 &
trap 'kill %1 2>/dev/null || true' EXIT

HEADERS=$(mktemp)
BODY=$(curl -s -D "$HEADERS" --retry-connrefused --retry 30 --retry-delay 1 \
  --max-time 120 http://localhost:8788/api/render)
TEXT=$(curl -s --max-time 30 "http://localhost:8788/api/render?format=text")

fail() { echo "FAIL: $1" >&2; exit 1; }

grep -q '412 Ellsworth Ave'  <<<"$BODY" || fail "address missing"
grep -q 'style="'            <<<"$BODY" || fail "no inlined styles"
grep -q '@media'             <<<"$BODY" || fail "media queries were dropped"
grep -q 'class="'            <<<"$BODY" || fail "classes stripped; @media cannot match"
grep -q '<!--\[-->'          <<<"$BODY" && fail "vue hydration markers present"
grep -q 'var(--'             <<<"$BODY" && fail "unresolved css variables"
grep -q 'oklch('             <<<"$BODY" && fail "unlowered oklch colors"
grep -q 'Base: 42150'        <<<"$TEXT" || fail "plaintext missing figures"

echo "PASS: workerd pipeline verified"
grep -i '^x-render-ms:' "$HEADERS" || true
```

```bash
chmod +x spike/email-pipeline/scripts/verify-workerd.sh
```

- [ ] **Step 7: Run the workerd verification**

```bash
cd spike/email-pipeline && pnpm verify:workerd
```

Expected: `PASS: workerd pipeline verified`, followed by an `x-render-ms` header.

**Record the cold and warm numbers in the spec.** Cloudflare's free tier allows 10ms CPU per request. If the warm figure exceeds that, the memoization is not enough and the spec's build-time-precompile fallback is live — say so explicitly rather than letting it pass unremarked.

- [ ] **Step 8: Commit**

```bash
git add spike/email-pipeline
git commit -m "feat(spike): compose edge email pipeline and verify in workerd"
```

---

## Deliberately deferred from the spec

Not gaps — scope calls, listed so they are not silently lost:

| Spec item | Deferred to | Why |
|---|---|---|
| Template discovery, virtual modules, generated types | Milestone 2 | Spec defines Milestone 1 as "no module packaging". The spike imports templates directly. |
| caniemail build-time lint | Milestone 2 | Needs the module's build hooks to exist first. |
| Preview routes (`/_email`, `/_email/:name`) | Milestone 2 | Same. |
| `EButton`/`EImg`/`ELayout` components | Milestone 4 | Spec sequences these after Milestone 3, so Litmus decides which are needed. |
| Bundle-size regression assertion | Milestone 2 | No CI for a throwaway spike; the check belongs with packaging. |
| `eval`/`new Function` dependency grep in CI | Milestone 2 | Confirmed clean for `tailwindcss@4.3.3` during planning; automation belongs with CI. |
| `*Dom` transformer chaining (parse once) | Milestone 2 | Task 4 uses the simpler string forms. Record the measured cost in Task 6 — if the warm number is over budget, this is the first lever, not a rewrite. |

## Milestone 1 exit criteria

- [ ] `pnpm test` green — 28 tests, six files.
- [ ] `pnpm verify:workerd` prints `PASS`.
- [ ] Cold and warm render times recorded in the spec, with an explicit verdict on the 10ms CPU budget.
- [ ] Spec open question 1 (`@import "tailwindcss"` via bundled string) answered in writing.
- [ ] Spec updated with the oklch/`var()` finding and whichever lowering strategy actually worked.
- [ ] A rendered sample saved to disk, ready to send at Milestone 3. **Nothing here proves the output renders correctly in a real email client** — only that the pipeline runs and produces plausible markup. Do not let a green suite read as compliance.
