# Handoff — nuxt-email-utils

Written 2026-08-09, at the end of Milestone 1. Read this before touching
anything. It exists so you do not re-derive facts that cost real effort, and
do not repeat mistakes that were already made and corrected.

Companion docs: [design-spec.md](design-spec.md) (architecture, decisions,
gaps) and [milestone-1-plan.md](milestone-1-plan.md) (how the spike was
built, task by task).

---

## 1. What this is

Maizzle produces excellent, compliant HTML email — but it is **build-time
only**. Its `render()` boots a Vite dev server and writes temp files, so it
cannot run in a Cloudflare Worker. Runtime-capable Vue email renderers exist
but do no compliance work at all.

So you choose between *compliant but build-time* and *edge-native but
non-compliant*. **Nobody serves the intersection.** This module is that
intersection: Tailwind-authored Vue templates → email-safe markup, rendered
per request on the edge.

The guiding principle is **integration, not invention**. Every heavy piece
already exists as maintained MIT work. The wiring — in an order that runs on
an edge runtime — is the entire product. If you find yourself writing a CSS
parser, a Tailwind implementation, or a template language, stop.

## 2. State: proven vs not

**Proven** (in real `workerd` via `wrangler pages dev`, not inferred):

- A Vue SFC becomes inlined HTML email + a plaintext part, entirely inside a
  Worker. 40 tests, 6 files.
- Runs **without `nodejs_compat`** — the strongest available evidence that
  nothing in the dep graph reaches for a Node builtin.
- Tailwind v4 compiles on the edge; its `var()`/`oklch()` output is lowered
  to email-safe CSS with pure JS only.
- `cold ≈ 43 ms, warm ≈ 7 ms` (wall-clock in local workerd, **not** billed
  CPU; an M-series Mac also flatters this vs a shared edge vCPU).

**NOT proven — do not let a green suite imply otherwise:**

- **No real email client has rendered any of this.** Litmus / Email on Acid
  is the blocking gate. Everything downstream is unproven until it passes.
- **Responsive email does not work.** `@media` rules survive into `<style>`,
  but elements also carry inline styles, and inline beats a selector rule
  without `!important`. The preserved rule can never win. Preservation is a
  *precondition*, not the feature.
- **Never run on a complete HTML document** — only fragments. `<style>` is
  injected at position 0, which would land before a doctype, and juice
  rewrites style elements in place; it never relocates them.
- **Cold path is ~4× over** Cloudflare's 10 ms free-tier CPU budget, and
  isolates evict routinely, so it is paid repeatedly. The spec's
  build-time-precompilation fallback is live, not hypothetical.

## 3. Hard-won facts — do not re-derive

Each of these cost real investigation. Treat as established.

**Build / bundling**
- Workers ban `eval`/`new Function`, so **SFC compilation must be build-time**.
  That is the *only* stage forced there.
- The build unlock is `@vitejs/plugin-vue` in `nitro.rollupConfig.plugins`.
  Costs ~500 bytes. Without it: `RollupError: … you need plugins to import
  files that are not JavaScript`.
- `@maizzle/framework@6.0.13`'s exports map has **only an `import`
  condition**, so `require.resolve()` throws `ERR_PACKAGE_PATH_NOT_EXPORTED`.
  Use `import.meta.resolve`. See `playground/build/maizzle-alias.ts`.

**Tailwind**
- `tailwindcss@4` core is pure JS — **no `dependencies` at all** — and
  compiles at runtime on the edge. `@tailwindcss/oxide` (native) is only the
  *file scanner*, and you don't need a scanner: the class list is in the HTML
  you just rendered.
- `tailwindcss@4.3.3/index.css` contains **zero `@import` statements** — it is
  self-contained. So `loadStylesheet` resolves exactly one id and never
  recurses. Make it **throw** on an unknown id; a silent empty stylesheet
  yields a colorless email that passes every other test.
- API: `compile(css, opts) → { build(candidates: string[]): string }`;
  `loadStylesheet(id, base) → { path, base, content }` (three fields).

**Maizzle**
- **Never import `transformers/index.js`** (the barrel). It statically imports
  the Tailwind transformer, dragging `oxfmt`→`@prettier/plugin-hermes`,
  `@tailwindcss/oxide` (.node), `lightningcss` (.node — passes the build,
  fails at *runtime*), and `browserslist` calling `require.resolve`. Four
  failure layers, each visible only after stubbing the previous.
- **Never import `render()`** — `createServer` from `vite` + `writeFileSync`.
- **Individual transformers deep-import cleanly** and run in workerd.
- `resolveProps` / `pruneVars` (postcss plugins) have **zero external
  imports** and are **default-export factories** — call them as
  `resolveProps()`. `tailwindCleanup` takes a *required config argument* and
  runs in a separate pass; it is deliberately not used.
- `inlineCss` wraps `juice` and **forces `removeStyleTags: false`** unless you
  override it. Pass `true` to get juice's default `getPreservedText` behaviour
  — otherwise the entire leftover stylesheet stays in the document.
- `sixHex` only expands 3-digit hex in the legacy `bgcolor`/`color`
  **attributes** — never inside `style="…"` values, where nearly every color
  actually lands after inlining.

**juice**
- **`parseCSS` only extracts flat top-level `rule` nodes — it never descends
  into any at-rule.** Tailwind v4's output is 100% `@layer`-wrapped, so
  without hoisting those layers first, **nothing inlines at all** — silently.
  This is the single highest-value discovery in the project; see
  `unwrapLayers` in `playground/server/utils/email/transform.ts`.

**postcss**
- Its sourcemap path reaches `new Function` (via `source-map-js`'s
  `quickSort`) and `require('fs')`. Pass **`map: false`** at every entry
  point — `PreviousMap`'s constructor early-returns, making the path
  unreachable rather than merely unreached.
- `new Function` is nonetheless **still present** in the built bundle twice:
  that dead `source-map-js` path, and Nuxt's own `vue.cjs.prod.js` with
  `registerRuntimeCompiler`. The honest claim is "none is ever *executed*",
  not "none is present". A CI grep needs an allowlist.

**html-to-text**
- Drops `<style>`/`<script>` in `recursiveWalk` **before selectors are
  consulted** (their `elem.type` is neither `'text'` nor `'tag'`). A
  `style: skip` selector is belt-and-braces, not the mechanism.
- v9→v10 had **no API changes** relevant here.

**Rejected dependency**
- `nuxt-email-renderer` drags ~9.8 MB across 331 shiki grammar chunks
  (2.24→4.23 MB gzip) **even with `codeHighlighting: false`**, unless you add
  a `nitro.alias` shiki stub. Its `render()` is otherwise the same
  `createSSRApp` + `renderToString` shape as ours.

## 4. Disproven — do not repeat

| Claim | Reality |
|---|---|
| "Maizzle fails because of Vite" | Surface error. The transformer layer is fine; only `render()` and the barrel are poisoned. |
| "Tailwind must be build-time" | The core compiler is edge-safe. Only the *scanner* is native, and it isn't needed. |
| "You must port ~1,100 lines of transformers" | Deep import works. |
| "Node tests prove edge behaviour" | **Wrong three separate times.** `lightningcss` passes a Node build and fails only at runtime. |
| Judging a dependency from its `package.json` dep list | Wrong twice. Read the actual entry point and follow the imports. |

## 5. Architecture as built

Only SFC compilation is forced to build time.

**Build:** `@vitejs/plugin-vue` into `nitro.rollupConfig.plugins`; theme CSS
and `tailwindcss/index.css` bundled as **strings** via a `#email-css` virtual
module (no filesystem in a Worker); `#maizzle/*` aliases for deep imports.

**Runtime** (`playground/server/utils/email/`, composed in `index.ts`):

```
render.ts     renderToString + strip Vue markers (<!--[-->, <!--]-->, <!---->)
              MUST NOT eat <!--[if mso]> conditionals
tailwind.ts   extractCandidates (sorted, deduped — doubles as cache key)
              compileCss via loadStylesheet
lower.ts      postcss(resolveProps, pruneVars) + culori oklch→hex
transform.ts  unwrapLayers → attributeToStyle → inlineCss → sixHex
              → hex expansion scoped to style="…" values
plaintext.ts  html-to-text
```

Compiled CSS is memoized in a **module-scope Map** (isolate lifetime), keyed
by the joined sorted candidate list.

**Two invariants that look cosmetic and are not:**
- **Never strip `class` attributes** — `@media` rules match on them.
- **Never apply document-wide string transforms.** An earlier version ran hex
  expansion over the whole document and rewrote `href="…#Fee"` → `#ffeeee`
  and `Order #A1B2C3` → `#a1b2c3`. Order IDs in transactional email are
  exactly `#`+hex shaped. Scope to `style="…"` values.

## 6. Known gaps (all pinned by tests)

1. **`color-mix()` survives** — Tailwind's `/N` opacity modifiers compile to
   it, with an `@supports` variant and **no plain-color fallback**. Outlook
   drops both → silent color loss. **Avoid `/N` modifiers in templates.**
   Reducing `color-mix(in srgb, <hex> N%, transparent)` → `rgba()` is ~4 lines
   with the `culori` pair already imported.
2. **One `var()` survives** — `bg-gradient-to-r` only. Its `@property` has no
   `initial-value` and `resolveProps` removes `@property` rules. Gradients are
   dead in Outlook anyway.
3. **`calc()` survives** — `padding: calc(0.25rem * 4)`. Outlook drops it.
   Constant-foldable: both operands are literals by that stage.
4. **MQ Level 4 range syntax** — `@media (width >= 48rem)`. Poorly supported;
   clients want `min-width:`. Compounds the responsive gap: the one
   responsive feature preserved is broken twice over.

Also absent: Maizzle's **`safeSelectors`** (rewrites escaped class names like
`.md\:text-lg`), a third independent reason the responsive path is unproven.

## 7. Next steps, in priority order

1. **Litmus / Email on Acid send.** Blocking. `playground/samples/report.html`
   is regenerated by the harness and ready to send. Until real clients render
   it, the module's entire claim is unvalidated.
2. **`!important` on responsive utilities** — without it responsive is
   unreachable. This is Maizzle's own answer.
3. **`<style>` placement in `<head>`** for complete documents. juice's
   `insertPreservedExtraCss` is the unused path to look at.
4. **Cache ceiling.** The key is **derived from caller data** (`Report.vue`
   has a conditional `:class`), so it grows with 2^N conditional classes, not
   with template count. It needs a bound regardless of how many templates
   exist. There is also no in-flight dedup: two concurrent cold requests both
   pay the full compile.
5. Range-syntax lowering, `safeSelectors`, and a **`wrangler.toml`** — there
   isn't one, so a real `pages deploy` runs under a *different* compatibility
   date than the verified `2025-07-15`.
6. **Module packaging:** `src/`, template discovery, generated types, preview
   routes (Rails/Laravel style — a dev-only route, not a devtools panel), and
   the build-time `caniemail` lint (npm `caniemail`, 2.0.2). The lint is the
   clearest differentiator — nobody ships it, and it is build-time by nature.
7. **`*Dom` transformer chaining.** Currently the chain uses string forms and
   `transform.ts` parses three ways (Maizzle AST twice, then regex over the
   serialized string). Regex-over-HTML grows without bound — raise this for
   *correctness*, not just the warm-path timing.

## 8. Upstream dependency risk

Maizzle's transformers are reachable only via `dist/` internals. Two tracks:

1. **Preferred:** an additive subpath-exports PR upstream.
2. **Fallback:** vendor the files with attribution — `attributeToStyle.js` and
   `removeAttributes.js` have zero external imports; the rest have one small
   pure-JS dep each.

The maintainer **declined meta-framework decoupling in maizzle/framework#1776**
on the grounds of needing "control of Tailwind compilation… steps to lower the
modern syntax" (that lowering is `lightningcss`). A subpath PR is additive and
distinct, but asks the same person to make internals loadable by a project
that bypasses his pipeline. **Ask before building on it** — the answer changes
nothing architecturally, only the maintenance story. Meanwhile `@maizzle/framework`
is pinned **exactly** (`6.0.13`); `dist/` internals can move on any patch.

All Maizzle imports are isolated behind `#maizzle/*` and consumed **only** by
`transform.ts` and `lower.ts`. Keep that boundary — it makes vendoring a
one-file change.

## 9. Working rules

- **Only `wrangler pages dev` counts as verification.** Run
  `cd playground && pnpm verify:workerd`. A Node pass proves nothing.
- **Pin every dependency exactly** — no `^`, no `~`.
- **Never bypass commit signing** with `--no-gpg-sign` if it fails; that is
  the owner's policy, not yours to disable.
- **Watch for tests that assert less than they appear to.** This was the
  single most recurring defect in Milestone 1 — it happened in four separate
  tasks: an untested `throw`, an untested `removeStyleTags`, a `style: skip`
  selector protecting nothing, and an untested cache. Tests written alongside
  code tend to pin the *outcome* the author expected rather than the
  *mechanism* they believe produces it. **Mutation-test anything load-bearing:
  delete the line, confirm the test fails.**

## 10. Commands

```bash
cd playground
pnpm install
pnpm test             # 40 tests, 6 files
pnpm verify:workerd   # build → workerd → 8 assertions → regenerate samples/
pnpm dev              # Nuxt dev; GET /api/render, ?format=text for plaintext
```

`verify-workerd.sh` has a pre-flight port check (a stale workerd on :8788 was
a false-PASS path — curl would hit the *old build*). It genuinely fails: break
an assertion and confirm.

## 11. One parked item

`playground/server/utils/email/transform.ts` (~line 155) has a stale comment
referencing a whitespace-compaction pass that was deleted. Doc-only, zero
behavioural effect.
