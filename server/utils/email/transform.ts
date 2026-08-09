import postcss from "postcss";
import { conv as expandShortHex } from "color-shorthand-hex-to-six-digit";
import { attributeToStyle } from "#maizzle/attributeToStyle";
import { inlineCss } from "#maizzle/inlineCss";
import { sixHex } from "#maizzle/sixHex";

/**
 * Tailwind v4 always wraps its output in `@layer` (`@layer base { ... }`,
 * `@layer utilities { .p-2 { ... } }`, responsive variants nest one level
 * deeper still: `@layer utilities { @media (...) { .md\:text-lg {...} } }`).
 *
 * juice's inliner (`utils.parseCSS` in @maizzle/framework's own `juice`
 * dependency) only extracts flat, top-level `rule` nodes for inlining — it
 * never descends into ANY at-rule, `@layer` included. Left as-is, every
 * Tailwind utility is invisible to `inlineCss`: nothing gets inlined, and
 * the untouched `@layer` block is left sitting in the leftover `<style>`
 * unchanged (verified directly — see task-4-report.md).
 *
 * Hoisting `@layer` children up to the root is NOT semantics-free: `@layer`
 * carries cascade-ordering weight (a later layer beats an earlier one
 * regardless of specificity), and hoisting discards that ordering. This is
 * harmless for what Tailwind actually emits here — preflight uses
 * zero-specificity `:where()` selectors precisely so layer order doesn't
 * matter — but it would not be safe in general. Once unwrapped, plain rules
 * become inlinable, and any at-rule nested inside (e.g. `@media`) simply
 * becomes a top-level at-rule — exactly the shape juice expects to inline
 * unconditional rules while leaving conditional ones untouched. This is a
 * mechanical tree restructuring done via postcss (already a dependency) —
 * not a hand-rolled parser or inliner. The loop guards against a `@layer`
 * nested inside another `@layer` (not emitted by Tailwind today, but would
 * otherwise survive one level deep, invisible to both inlining and
 * preservation).
 */
function unwrapLayers(css: string): string {
  // `map: false` is load-bearing on Workers — see the long note on the same
  // option in lower.ts. Without it postcss builds a `PreviousMap`, which on
  // finding a `/*# sourceMappingURL=` annotation reaches `source-map-js`'s
  // `quickSort` and its `new Function(...)`, banned in workerd. Both postcss
  // entry points must set it.
  const root = postcss.parse(css, { map: false });

  let hasLayer = true;
  while (hasLayer) {
    hasLayer = false;
    root.walkAtRules("layer", (atRule) => {
      hasLayer = true;
      if (atRule.nodes && atRule.nodes.length > 0) {
        atRule.replaceWith(atRule.nodes);
      } else {
        // Bodyless `@layer name;` declarations carry nothing to hoist.
        atRule.remove();
      }
    });
  }

  return root.toString();
}

/**
 * Runs `fn` over the value of every `style="..."` attribute in `html`,
 * leaving link/tracking fragments, body text, and every other attribute
 * untouched. The hex-expansion fixup below needs exactly this scoping —
 * `expandShortHex` cannot tell a colour from a hex-shaped URL fragment or
 * order ID, so it must never see anything but a declaration value.
 */
function mapStyleAttrValues(html: string, fn: (value: string) => string): string {
  return html.replace(/style="([^"]*)"/g, (_match, value: string) => `style="${fn(value)}"`);
}

/**
 * TRANSFORMERS DELIBERATELY EXCLUDED FROM THE CHAIN, and why:
 *
 * - `removeAttributes` — would strip `class`, which the preserved `@media`
 *   rules match on. Excluding it is a correctness requirement here.
 * - `addAttributes` — purely cosmetic default attributes; adds nothing this
 *   spike is trying to prove.
 * - `safeSelectors` — NOT excluded on principle, just not reached. The spec's
 *   runtime step 6 names it in the documented chain and it does exist
 *   (@maizzle/framework/dist/transformers/safeSelectors.js); it rewrites
 *   escaped class names (`.md\:text-lg` → `md-text-lg`) for clients that choke
 *   on the backslash escape. Deferred to Milestone 2 because it is only
 *   meaningful once the preserved responsive path actually does something (see
 *   the specificity note in `inlineCss` below), and adding it now would change
 *   both the emitted class attribute and the preserved selector with no test
 *   able to say whether the result renders better. It is a THIRD independent
 *   reason the responsive path is unproven, alongside the inline-vs-selector
 *   specificity problem and the un-downlevelled range syntax: even where a
 *   preserved rule could win and the client could parse the range query, a
 *   client that mishandles `\:` in the selector still would not match it.
 */
export function applyTransforms(html: string, css: string): string {
  // KNOWN GAP — this prepends the <style> block at position 0, which is only
  // correct because every input the pipeline has ever been given is a FRAGMENT
  // (`Report.vue` is a bare <table>; every transform.test.ts input is a
  // fragment). Given a real document (`<!DOCTYPE html><html><head>…`) the
  // <style> would land BEFORE the doctype, and nothing downstream moves it:
  // juice's `removeStyleTags` path rewrites the style element in place, and its
  // only head-insertion path is `insertPreservedExtraCss`, which we do not use.
  // So head placement (the spec's runtime step 8, which originally read "hoist
  // … into a <style> block in <head>") is unimplemented AND unverified — the
  // spec has been corrected to say so. This is the FIRST thing
  // Milestone 2 must handle when it introduces a full-document layout.
  const withStyles = css ? `<style>${unwrapLayers(css)}</style>${html}` : html;

  let out = attributeToStyle(withStyles);
  out = inlineCss(out, {
    // Un-inlinable rules (@media, @font-face) stay in <style> rather than being
    // dropped, which is what nuxt-email-renderer's regex chain does.
    //
    // Be precise about what that buys, because it is less than it looks. An
    // inline `style` declaration outranks ANY selector-based rule that lacks
    // `!important`, in every conforming client. So for the ordinary Tailwind
    // pattern — a base utility plus a responsive override, e.g.
    // `text-base md:text-lg` — the base utility is inlined onto the element and
    // the preserved `@media .md\:text-lg{font-size:1.125rem}` can never win.
    // See samples/report.html: the <td> carries both `style="…font-size:1rem…"`
    // and the preserved media rule, and the media rule is inert.
    //
    // Preservation therefore only has an effect for properties with NO
    // competing inlined base utility (`md:hidden` with no base `hidden`). That
    // is not how Tailwind is usually written. Maizzle's answer is to emit
    // responsive utilities with `!important`; nothing here does that, and it is
    // Milestone 2 scope. Compounding it, the preserved block is emitted in
    // Media Queries Level 4 range syntax (`@media (width >= 48rem)`), which
    // several major clients cannot parse at all — see lower.ts gap 4.
    //
    // Bottom line: preserving @media is strictly better than deleting it, and
    // it is a precondition for responsive email — but responsive email is NOT
    // demonstrated by this spike.
    preserveMediaQueries: true,
    preserveFontFaces: true,
    // Maizzle's inlineCss wrapper (inlineCssDom) forces `removeStyleTags:
    // false` unless overridden here, which leaves the ENTIRE leftover
    // stylesheet behind minus only the selectors that happened to match an
    // element — every non-matching preflight rule stays, unbounded payload
    // growth (verified directly — see task-4-report.md). Setting this to
    // true routes through juice's `getPreservedText`, which keeps only what
    // preserveMediaQueries/preserveFontFaces ask for and drops the rest,
    // since it's already been applied inline wherever it matched.
    removeStyleTags: true,
  });
  // sixHex (see node_modules/@maizzle/framework/dist/transformers/sixHex.js)
  // expands 3-digit hex in the legacy `bgcolor`/`color` HTML attributes —
  // the surface it's built for. It does NOT touch `style="..."` attribute
  // values, which is where nearly every color actually lands once inlineCss
  // has run, so the two steps below extend the same conversion to that
  // second surface. Between the two, both surfaces are covered.
  out = sixHex(out);
  // `expandShortHex` is the exact function `sixHex.js` imports internally
  // (from `color-shorthand-hex-to-six-digit`) — reused here, not
  // reimplemented. Its own README applies it to whole documents, but that
  // conv() also matches (and lowercases) hex-shaped substrings anywhere in
  // a string — an href fragment like `#Fee` or body text like `Order
  // #A1B2C3` is indistinguishable from a color to it. Scoping it through
  // `mapStyleAttrValues` (the same primitive used for whitespace compaction
  // below) keeps it off everything except `style="..."` values, where it's
  // unambiguously a color.
  out = mapStyleAttrValues(out, (value) => expandShortHex(value) as string);

  return out;
}
