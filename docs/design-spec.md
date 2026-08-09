# nuxt-email-utils — Design Spec

**Date:** 2026-08-08
**Status:** Draft, pending review
**Package:** `nuxt-email-utils` — decided 2026-08-09 when the repo was created; supersedes the working-name entry in Open Decisions.

## Problem

Authoring HTML email is hostile: nested tables, inline styles on every element,
Outlook rendering through Word's engine, Gmail clipping past ~102KB. Maizzle
solves this well and is actively maintained, but it is build-time only — its
`render()` boots a Vite dev server (`createServer`) and writes temp files
(`writeFileSync`/`mkdirSync`), so it cannot run inside a Cloudflare Worker.

Runtime-capable Vue email renderers exist (`nuxt-email-renderer`, `vue-email`)
but do no compliance work at all — `nuxt-email-renderer`'s entire
post-processing is a regex chain that strips hydration markers and deletes
`<style>` blocks, and `vue-email` has had no substantive commit since November
2024.

So today you pick between *compliant but build-time* and *edge-native but
non-compliant*. Nobody serves the intersection. `nuxt-email-utils` is that
intersection: **Tailwind-authored Vue email templates, compiled to compliant
markup, rendered per-request on edge runtimes.**

## Non-goals

Explicitly out of scope for v1, each for a stated reason:

- **Sending / transports.** Resend, SES, and Postmark all accept
  `{ html, text }` over HTTP. A transport abstraction is a ~10-line `fetch` per
  provider and adds no value until a project has several email types. The
  module returns a rendered payload; callers send it.
- **Mailer framework** (Mailable objects, queueing, `Mail::fake()` assertions,
  `deliver_later`). Real gaps in the Nuxt ecosystem, but a separate product.
  Building them here would couple an unproven rendering pipeline to an
  unproven mail API. Revisit once the renderer has consumers.
- **i18n, attachments, inline images.** Additive later; none affect the
  architecture.
- **Screenshot testing.** Litmus and Email on Acid do this. The module
  consumes their verdict (see Milestone 3); it does not replace them.

## Design principle: stay small

The module is **integration, not invention**. Every heavy piece already exists
as maintained MIT work — `tailwindcss` core compiles CSS, `juice` inlines it,
Maizzle's transformers encode the Outlook quirks, `caniemail` holds the
compatibility data, `vue/server-renderer` renders. What does not exist is
something wiring them together in an order that runs on an edge runtime. That
wiring is the whole product.

Concretely, this rules out: writing a CSS parser, a Tailwind implementation, an
HTML sanitiser, a template language, or a component library beyond the few
places where Outlook knowledge cannot be expressed as a transform. When a
choice arises between building a capability and depending on one, depend —
and if no dependency fits, prefer narrowing the feature to widening the module.

A reviewer should be able to read the runtime pipeline top to bottom in one
sitting. If it stops fitting in your head, that is the signal to cut scope
rather than add structure.

## Verified constraints

Established by probing in real `workerd` via `wrangler pages dev`, not inferred
from Node. Testing in Node dev and inferring Workers behaviour was wrong three
separate times during discovery — **only `wrangler pages dev` counts**, and
that rule is binding on this module's CI.

| Fact | Consequence |
|---|---|
| Workers ban `eval` / `new Function` | SFC compilation must be build-time. This is the *only* stage forced there. |
| Vue SFCs compile for Nitro via `@vitejs/plugin-vue` in `nitro.rollupConfig.plugins` (`include: "**/*.vue"`) | The core build unlock. ~500 bytes. Without it: `RollupError: … you need plugins to import files that are not JavaScript`. |
| `tailwindcss@4` core is pure JS — no `dependencies`, no `optionalDependencies`, no `eval`/`new Function` in `dist` | Tailwind compiles **at runtime on the edge**. `compile()` + `.build(candidates)` verified in workerd. |
| `@tailwindcss/oxide` (native) is only the *file scanner*, reached via `@tailwindcss/node\|postcss\|vite` | No scanner needed — the class list is in the HTML just rendered. |
| Maizzle's individual transformers deep-import cleanly | `sixHex`, `attributeToStyle`, `addAttributes`, `removeAttributes`, `inlineCss` all ran in workerd. `juice` inlined CSS in workerd. |
| Maizzle's `transformers/index.js` barrel does **not** work | Statically imports the Tailwind transformer, dragging `oxfmt`→`@prettier/plugin-hermes`, `@tailwindcss/oxide` (.node), `lightningcss` (.node, fails at *runtime*), and `browserslist` calling `require.resolve`. Four failure layers, each visible only after stubbing the previous. **Never import the barrel.** |
| `@maizzle/framework` exports map is `{".": …}` only | Deep imports need a bundler alias until subpath exports land upstream. |
| `nuxt-email-renderer` drags ~9.8 MB / 331 shiki grammar chunks (2.24→4.23 MB gzip) even with `codeHighlighting: false` | Rejected as a dependency; would need a `nitro.alias` shiki stub. |
| **The Milestone 1 worker bundle DOES contain `new Function`, in two places** | The ban above is on *executing* it, and the artifact we shipped carries two dormant occurrences. **(a)** `chunks/virtual/entry.mjs` bundles `vue/dist/vue.cjs.prod.js` — the *full* Vue build including the runtime compiler — and calls `registerRuntimeCompiler(compileToFunction)` at init. This comes from Nuxt's own `nuxt-root.vue` / `nuxt-error-page.vue`, not from our pipeline; it never fires because nothing compiles a string template at runtime, but it is also dead weight in a 1.72 MB worker. **(b)** `chunks/routes/api/render.get.mjs` carries `source-map-js`'s `quickSort`, reached from postcss's `PreviousMap` when CSS contains a `/*# sourceMappingURL=` annotation. That one was *live* until Milestone 1's final pass set `map: false` on both postcss entry points, which makes the branch unreachable rather than merely unreached. **The honest claim is "no `eval`/`new Function` is ever executed", not "none is present".** A CI grep for these literals must therefore allowlist by origin, not assert absence. |
| The workerd PASS was obtained under `--compatibility-date=2025-07-15` | Scoping caveat, not a result. There is no `wrangler.toml` in the spike, so a real `pages deploy` would run under whatever Cloudflare defaults to — a *different* compat date than the one verified. The pin exists only because wrangler defaults to today's UTC date and `wrangler@4.120.0`'s bundled workerd refuses to boot past 2026-08-08. Deploy config (and re-verifying under the deployed compat date) is Milestone 2's call. |

`react-email` is the precedent for the runtime model: `@react-email/render`
depends only on `entities`, `html-to-text`, `html5parser`, `prettier`;
`@react-email/tailwind` on `tailwindcss` v4 + `css-tree`. All pure JS.

## Architecture

Two stages. Only SFC compilation is forced to build time.

### Build time (Nuxt module)

1. Register `@vitejs/plugin-vue` into `nitro.rollupConfig.plugins` (unshift,
   `include: "**/*.vue"`).
2. Discover templates under `emailsDir` (default `server/emails/`), expose them
   via a virtual module.
3. Resolve the theme stylesheet source (`@import "tailwindcss"` plus the
   project's `@theme` block) and bundle it into the server build as a
   **string**. It is *not* compiled here — this stage only makes the source
   reachable at runtime, where Tailwind compiles it against the actual
   candidates.
4. Generate types mapping template name → props, so `renderEmail()` is
   type-checked.
5. Run the caniemail lint over template sources; report at build.

### Runtime (edge)

`renderEmail(Template, props, options?)` → `{ html, text, subject? }`

1. `renderToString(createSSRApp(Template, props))` — `vue/server-renderer`.
2. Strip Vue hydration markers (`<!--[-->`, `<!--]-->`). These leak into output
   on the first `v-for`; observed immediately during discovery.
3. Extract class candidates from the rendered HTML.
4. `tailwindcss` `compile(themeCss).build(candidates)` → CSS.
5. **Lower modern CSS to email-safe CSS.** Tailwind v4 output is unusable in
   email as emitted: it is heavily `var()`-based (Outlook has no custom
   property support) and its default theme carries **286 `oklch()`
   declarations** — every default color — plus `color-mix()`. `oklch()` has
   effectively no email-client support, so compiled straight through the email
   renders colorless. `lightningcss` is what normally lowers this, and it is a
   native binary that cannot run on Workers.

   **Tailwind's core compiling on the edge and its output being email-safe are
   two separate claims; only the first was verified during discovery.** This
   step is the difference.

   Resolution is by dependency, not invention: Maizzle's `resolveProps` and
   `pruneVars` postcss plugins inline custom properties and drop the dead
   declarations — both have *zero external imports*, and `postcss` itself is
   pure JS. Color-space conversion is ours, ~30 lines over `culori` (zero
   dependencies, and already in Maizzle's own tree).

   **Verified in Milestone 1:** this works, with pure JS and no fallback — the
   project theme is untouched and `lightningcss-wasm` was not required.
   Precisely: **every `oklch()` Tailwind emits is converted, and every `var()`
   is resolved except the single gradient case listed below**; the pipeline
   does not return categorically var-free CSS for arbitrary utilities, only for
   the ones email can use anyway. Order matters conceptually (custom properties
   must be inlined before their values can be converted) though both orders
   happened to produce identical output on the candidate sets tested.

   **Four known gaps remain; the first two are pinned by tests:**

   - **`color-mix()` survives unconverted.** Tailwind's `/N` opacity
     modifiers (`text-red-700/50`) compile to `color-mix()`, emitted with an
     `@supports` variant and *no plain-color fallback declaration*. Outlook's
     Word engine supports neither form, so both are dropped and the text
     renders in the inherited color — silent color loss, the same failure
     class as unlowered `oklch()`. Reducing
     `color-mix(in srgb, <hex> N%, transparent)` to `rgba()` is a small
     follow-up using the `culori` pair already imported. **Until then, avoid
     `/N` opacity modifiers in email templates.** (Note: the `::placeholder`
     occurrence in preflight is benign — it is preceded by
     `color: currentcolor`.)
   - **One `var()` survives**, for `bg-gradient-to-r` only:
     `linear-gradient(var(--tw-gradient-stops))`. Its `@property` has no
     `initial-value` and `resolveProps` removes `@property` rules, so nothing
     can resolve it. Gradients are dead in Outlook regardless.
   - **`calc()` survives into inlined styles.** Found in Milestone 1 Task 6,
     in the actual workerd output: Tailwind v4 emits spacing and line-height
     unevaluated, and `resolveProps` does not fold them, so declarations reach
     the inline `style` attribute as `padding: calc(0.25rem * 4)` and
     `line-height: calc(1.5 / 1)`. **Outlook's Word engine does not support
     `calc()`**, so it drops them — padding and line-height silently lost on
     Windows Outlook. Same failure class as unlowered `oklch()`. Both operands
     are literals by this stage, so this is constant-foldable in pure JS with
     no new dependency: **a Milestone 2 candidate**, to be confirmed against
     Litmus in Milestone 3.
   - **Media Queries Level 4 range syntax survives.** Tailwind v4 emits
     responsive variants as `@media (width >= 48rem)`, not
     `@media (min-width: 48rem)` — confirmed in the committed
     `samples/report.html`. Range syntax has poor email-client support
     (Outlook.com, Yahoo and older Gmail need the `min-width:` form), so the
     one responsive construct the pipeline preserves is unparseable to a good
     share of the clients that would otherwise honour it. Downlevelling this is
     exactly the `lightningcss` job this design replaces, so it must be done in
     pure JS. **This compounds the responsive-preservation gap below: the
     preserved rule is broken twice over — outranked by the inlined base
     utility *and* written in syntax several major clients cannot read.**
     Milestone 2.
6. Chain Maizzle DOM transformers in their documented order (per
   `transformers/index.d.ts`): inline links → *[Tailwind — our step 4 output
   substitutes here; Maizzle's own `tailwindcss` transformer is never
   imported, since it is what drags the native binaries]* → safe selectors →
   attribute-to-style → inline CSS → remove attributes → … Each transformer
   exports a `*Dom` form; parse once and chain rather than re-parsing per step.

   **Milestone 1 shipped a subset, and the exclusions are not all equal.**
   `removeAttributes` is excluded on purpose and permanently-ish: it would
   strip `class`, which the preserved `@media` rules match on. `addAttributes`
   is cosmetic. **`safeSelectors` is neither — it was simply not reached**, and
   its absence was undocumented until the final Milestone 1 review. It rewrites
   escaped class names (`.md\:text-lg` → `md-text-lg`) for clients that choke
   on the backslash escape, and it is a **third independent reason the
   responsive path is unproven**: even in the case where a preserved rule could
   win the cascade and the client could parse the range query, a client that
   mishandles `\:` in a selector still would not match it. Add it in
   Milestone 2, alongside the `!important` and range-syntax work — the three
   only pay off together.
7. Inline CSS (`juice`, or `@css-inline/css-inline-wasm`).
8. **Keep un-inlinable rules — `@media`, pseudo-classes — in a `<style>` block
   rather than discarding them**, which is what `nuxt-email-renderer`'s regex
   chain does. This is a *precondition* for responsive email; on its own it is
   not enough, and Milestone 1 did not achieve responsive email. Two
   corrections to the original framing:

   - **Placement is not implemented.** Milestone 1 prepends the `<style>` at
     position 0 of the fragment. Every input the pipeline has ever seen is a
     fragment (`Report.vue` is a bare `<table>`), so this has never been
     exercised against a complete document — where the `<style>` would land
     *before* the doctype. Nothing downstream relocates it: juice's
     `removeStyleTags` path rewrites the style element in place, and its only
     head-insertion path is `insertPreservedExtraCss`, which the pipeline does
     not use. **Head placement is therefore unimplemented and unverified, and
     is the first thing Milestone 2 must handle when it introduces a
     full-document layout.**
   - **The preserved rule is inert for the common Tailwind pattern.** An inline
     `style` declaration outranks any selector-based rule without
     `!important`, in every conforming client. `samples/report.html` shows it
     directly: the `<td>` carries `class="… text-base md:text-lg"` *and*
     `style="… font-size:1rem …"`, while the preserved block holds
     `@media (width >= 48rem){ .md\:text-lg{font-size:1.125rem} }` — that rule
     can never win. Preservation only has an effect for properties with no
     competing inlined base utility (`md:hidden` with no base `hidden`), which
     is not how Tailwind is normally written. **Maizzle's answer is to emit
     responsive utilities with `!important`; that is the Milestone 2 fix**, and
     it is deliberately not implemented in Milestone 1.
9. Derive the plaintext part.

### Runtime cost and caching

Steps 3–8 run per send. Cloudflare's CPU budget (10ms on the free tier) makes
an uncached Tailwind compile per request a live risk, and this is the most
likely place the design fails in production rather than in test.

Mitigation: memoize compiled CSS at **module scope**, keyed by the sorted
candidate list. Module scope persists across requests within a Worker isolate,
so steady-state traffic pays the compile roughly once per isolate rather than
once per send. The candidate set for a given template is near-stable — it
varies only with conditional classes — so hit rates should be high.

**Caution, from Milestone 1 Task 6:** "varies only with conditional classes"
means the cache key is *derived from caller data*, not from the template alone.
`Report.vue` alone produces two distinct keys depending on whether any scenario
profit is negative; N independent conditional classes yield up to 2^N keys. So
the map needs a ceiling (LRU or cap) **regardless of how many templates exist**
— unbounded module-scope growth driven by request input is the risk, not
template count.

If measurement shows this is still too slow, the fallback is to precompute each
template's CSS at build time from its source classes and ship it as a string,
keeping runtime compilation as an opt-in for templates using dynamically
constructed class names. **This must be measured in `workerd` under load, not
reasoned about.**

## Components

A small set of email-safe Vue components, on the principle that **encoded
knowledge beats transforms** — a transform cannot infer that a rounded button
needs a VML fallback, but a component can just contain one.

v1: `EButton` (with VML fallback), `ELayout`, `ESection`, `EImg` (forces
explicit `width`/`height`, which Outlook requires). Deliberately minimal —
generic component libraries already exist; the value here is the Outlook
knowledge baked in.

## Compliance linting

Build-time lint over template sources using the `caniemail` npm package
(2.0.2), warning on constructs unsupported by target clients — e.g. `max-width`
being dropped by Outlook. Targets configurable; defaults `gmail`, `apple-mail`,
`outlook`, `yahoo`.

Warn by default, `failOnError` opt-in. **Nobody ships this**, and it is the
clearest differentiator against both Maizzle and every runtime renderer.

## Preview

Dev-only Nitro routes, following Rails (`/rails/mailers` index) and Laravel
(return the mailable from a route, it renders):

- `/_email` — index of discovered templates
- `/_email/:name` — renders one with fixture data, HMR live

Fixtures colocated with templates (`FlipAnalysis.fixtures.ts`). Dev-only —
never registered in production builds.

## Dependency strategy

Maizzle's transformers are MIT and reachable only via `dist/` internals today.
Two-track approach:

1. **Preferred:** land an additive subpath-exports PR upstream, then deep-import
   against a stable public surface.
2. **Fallback:** vendor the five transformers with attribution.
   `attributeToStyle.js` and `removeAttributes.js` have zero external imports;
   the rest have one small pure-JS dependency each.

Either way, isolate all Maizzle imports behind a single internal adapter module
so switching tracks is a one-file change. **Pin `@maizzle/framework` exactly**
until subpath exports land — `dist/` internals can move on any patch release.

Track 1 is a preference, not a dependency. The maintainer declined
meta-framework decoupling in maizzle/framework#1776 on the grounds of needing
"control of Tailwind compilation… steps to lower the modern syntax" (that
lowering is `lightningcss`, and his architectural position and the Workers
incompatibility are the same fact). The subpath PR is additive and distinct
from what he declined, but it asks the same person to make internals loadable
by a project that bypasses his pipeline. **Ask before building on it** — the
answer changes nothing architecturally but changes the maintenance story.

## Testing

- **Unit** (vitest, Node): transformer chain, class extraction, hoisting,
  plaintext derivation, memoization keys.
- **Integration (`workerd`, required):** build the fixture app, `wrangler pages
  dev`, assert rendered output over HTTP. Node-only passes prove nothing —
  `lightningcss` in particular passes the build and fails only at runtime.
  CI must run this on every PR.
- **Bundle-size regression:** assert worker size against a ceiling. Catches
  exactly the shiki-class failure that disqualified `nuxt-email-renderer`.
- **Dependency audit:** grep the runtime tree for `new Function` / `eval(` in
  CI. Confirmed clean for `tailwindcss@4.3.3`; must stay clean as deps move.
- **Client rendering:** manual, via Litmus or Email on Acid (Milestone 3).

## Milestones

1. **Pipeline spike.** Vue SFC → Tailwind → transformers → inlined HTML +
   plaintext, verified in `workerd`. No module packaging, no components.
   Resolves the theme-as-bundled-string question below.
2. **Module packaging.** Build wiring, virtual modules, generated types,
   preview routes, caniemail lint.
3. **Compliance gate.** Send real output to Litmus/Email on Acid across the
   four default clients. **Blocking:** the module's entire claim is compliant
   markup, and until this passes, the pipeline is verified to *run*, not to be
   *correct*. Everything downstream is unproven without it.
4. **Components** (`EButton` VML fallback, `EImg`, `ELayout`), informed by what
   Milestone 3 finds broken.
5. **Docs and release.**

## Risks

| Risk | Severity | Handling |
|---|---|---|
| Compliance never verified against real clients | **High** — invalidates the value proposition | Milestone 3 gates everything after it |
| `var()` / `oklch()` lowering insufficient without `lightningcss` | **High** — an email with no colors renders as a failure, not a degradation | Runtime step 5; Milestone 1 proves or disproves it, with hex-`@theme` override as the cheap fallback |
| Runtime CPU budget exceeded on Workers free tier | High | Isolate-scope memoization; build-time precompile fallback; measure in workerd under load |
| Maizzle `dist/` internals shift on a patch release | Medium | Exact pin + adapter boundary + vendoring fallback |
| Full `@import "tailwindcss"` fails via bundled theme string | Medium — degrades the DX pitch to "a Tailwind subset" | Milestone 1 resolves before packaging |
| Transformer chain order wrong in ways tests don't catch | Medium | Follow documented order; Milestone 3 is the real check |

## Open questions

1. ~~**Does a full `@import "tailwindcss"` work when the theme arrives via
   `loadStylesheet` as a bundled string?**~~ **ANSWERED — yes.** Verified in
   Milestone 1 Task 2: `loadStylesheet` resolved exactly one id
   (`"tailwindcss"`) and never recursed, because `tailwindcss@4.3.3`'s
   `index.css` is self-contained. The full theme compiles from a bundled
   string with no filesystem.
2. **Will the maintainer accept the subpath-exports PR?** → Ask before
   Milestone 2.
3. ~~**What is the actual per-render CPU cost in workerd, cached and
   uncached?**~~ **ANSWERED — cold ≈ 42–45 ms, warm ≈ 3–8 ms.** Measured in
   Milestone 1 Task 6 via `wrangler pages dev` against `Report.vue` (a
   four-element template, seven utility classes), sampled over three fresh
   isolates and eight repeat requests.

   **Verdict against the 10 ms free-tier CPU budget:**

   - **Warm path passes, but with almost no headroom.** 3–8 ms against a 10 ms
     ceiling, on the smallest realistic email that exists. A production report
     with a header, logo, button, footer and twenty rows gives `juice` more
     elements to walk and Tailwind more candidates to compile. Treat this as
     *provisionally* in budget, not comfortably in it.
   - **Cold path exceeds the budget by roughly 4×.** 42–45 ms on the first
     request an isolate serves. Isolates are evicted routinely (idle eviction,
     deploys, cold regions), so this is paid repeatedly in production, not
     once ever. **Module-scope memoization alone does not solve this** — it
     only amortises the cost across an isolate's lifetime. **The build-time
     precompile fallback described above is therefore live**, and is the first
     lever to pull in Milestone 2; the deferred `*Dom` chaining (parse once)
     is the second, for the warm path.

   **Caveat — these are wall-clock, not billed CPU.** `Date.now()` measures
   elapsed time; Cloudflare bills CPU time. For this pipeline (synchronous,
   allocation-heavy, no I/O) the two are close but not identical, and
   `workerd`'s clock is deliberately coarse. Local `workerd` also ran on an
   M-series Mac, which is *faster* than a shared edge vCPU, so if anything
   these figures flatter the warm path relative to production. **An
   authoritative number requires deploying and reading Cloudflare's own
   request analytics; this spike has not produced one.**

## Open decisions (confirm before implementation)

- ~~**Module name.**~~ **RESOLVED** — `nuxt-email-utils`, fixed by the repo
  created 2026-08-09.
- **Templates directory.** `server/emails/` (proposed — templates are
  server-only and this keeps them out of the client bundle) vs `app/emails/`.
- **Plaintext strategy.** Default to deriving from HTML (`html-to-text`,
  general and zero-effort) with a per-template override. The alternative — a
  shared content-structure object feeding both HTML and text so the parts
  cannot drift — is stronger but imposes an authoring model on consumers.
  Proposal: derive by default, support the structured override.
- **Inliner.** `juice` (verified in workerd) vs `@css-inline/css-inline-wasm`
  (zero-dep WASM, smaller, unverified). Proposal: `juice` for v1, revisit on
  bundle-size pressure.
