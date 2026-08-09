# nuxt-email-utils

Tailwind-authored Vue email templates, compiled to email-safe markup, rendered
**per request on edge runtimes**.

> **Status: proven spike, not a module yet.** There is no `src/`, no Nuxt
> module, and nothing published. What exists is a working end-to-end pipeline
> in `playground/`, verified in real `workerd`. Read [the design
> spec](docs/design-spec.md) and the [handoff notes](docs/HANDOFF.md) before
> building on it.

## Why this exists

Authoring HTML email is hostile — nested tables, inline styles everywhere,
Outlook rendering through Word's engine, Gmail clipping past ~102KB.

[Maizzle](https://maizzle.com) solves this well and is actively maintained,
but it is **build-time only**: its `render()` boots a Vite dev server and
writes temp files, so it cannot run inside a Cloudflare Worker.

Runtime-capable Vue email renderers exist, but do no compliance work —
`nuxt-email-renderer`'s entire post-processing is a regex chain that strips
hydration markers and *deletes* `<style>` blocks; `vue-email` has had no
substantive commit since November 2024.

So today you choose between *compliant but build-time* and *edge-native but
non-compliant*. Nobody serves the intersection. That intersection is the
whole product.

## What is proven

Verified in real `workerd` via `wrangler pages dev` — **not** inferred from a
Node test run, which was wrong three separate times during discovery:

- A Vue SFC becomes inlined HTML email **plus a plaintext part**, entirely
  inside a Cloudflare Worker.
- It runs **without `nodejs_compat`** — the strongest available evidence that
  nothing in the dependency graph reaches for a Node builtin.
- Tailwind v4's compiler runs on the edge. Its `oxide` native binary is only
  the file scanner, and no scanner is needed — the class list is in the HTML
  just rendered.
- Tailwind's `var()`-based output and its 286 `oklch()` colors — neither of
  which Outlook supports — are lowered to email-safe CSS using **pure JS
  only**. `lightningcss`, which normally does this, is a native binary that
  cannot run on Workers.
- 40 tests, 6 files.

```
cold ≈ 43 ms   warm ≈ 7 ms   (wall-clock in local workerd, not billed CPU)
```

Cloudflare's free tier allows 10 ms CPU per request. **The cold path exceeds
that by roughly 4×**, and isolates are evicted routinely, so it is paid
repeatedly — the build-time precompilation fallback described in the spec is
live, not hypothetical.

## What is NOT proven

Stated plainly because a green suite here is easy to over-read:

- **Nothing has been rendered by a real email client.** The pipeline is
  verified to *run* and to emit plausible markup. Litmus / Email on Acid is
  the blocking gate before any of this is trustworthy.
- **Responsive email does not work yet.** `@media` rules survive into a
  `<style>` block, but elements also carry inline styles, and inline beats a
  selector rule without `!important`. The preserved rule can never win. It is
  also emitted in Media Queries Level 4 range syntax (`@media (width >=
  48rem)`), which several major clients cannot parse.
- **The pipeline has never run on a complete HTML document** — only fragments.
  `<style>` is injected at position 0, which would land before a doctype.
- Four known CSS gaps are documented and pinned by tests: `color-mix()`,
  a gradient `var()`, `calc()`, and the range syntax above.

## Layout

```
playground/    the working spike — a self-contained Nuxt app, own package.json
docs/          design spec, handoff notes, Milestone 1 implementation plan
```

`playground/` is runnable exactly as-is:

```bash
cd playground
pnpm install
pnpm test            # 40 tests
pnpm verify:workerd  # builds, boots workerd, asserts, writes samples/
```

`pnpm verify:workerd` is the only verification that counts. A passing Node
run proves nothing about the edge — `lightningcss` passes a Node build and
fails only at runtime.

## Next (Milestone 2)

1. **Litmus / Email on Acid send** — blocking; everything else is unproven
   until real clients render the output.
2. `!important` on responsive utilities, without which responsive is
   unreachable.
3. `<style>` placement in `<head>` for full documents.
4. A ceiling on the CSS cache — its key is derived from caller data, so it
   grows with 2^N conditional classes, not with template count.
5. Range-syntax lowering, Maizzle's `safeSelectors`, and a `wrangler.toml` so
   deploys run under the compatibility date actually verified.
6. Module packaging: `src/`, template discovery, generated types, preview
   routes, and the `caniemail` build-time lint.

## Design principle

**Integration, not invention.** `tailwindcss` compiles CSS, `juice` inlines
it, Maizzle's transformers encode the Outlook quirks, `caniemail` holds the
compatibility data, `vue/server-renderer` renders. What does not exist is
something wiring them together in an order that runs on an edge runtime.
That wiring is the product.

## License

MIT
