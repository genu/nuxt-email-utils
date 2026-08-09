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
  const root = postcss.parse(css);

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
 * untouched. Both post-inlining fixups below (hex expansion, whitespace
 * compaction) need exactly this scoping, so it's one shared primitive
 * rather than two near-identical regexes.
 */
function mapStyleAttrValues(html: string, fn: (value: string) => string): string {
  return html.replace(/style="([^"]*)"/g, (_match, value: string) => `style="${fn(value)}"`);
}

export function applyTransforms(html: string, css: string): string {
  const withStyles = css ? `<style>${unwrapLayers(css)}</style>${html}` : html;

  let out = attributeToStyle(withStyles);
  out = inlineCss(out, {
    // Un-inlinable rules (@media, @font-face) stay in <style> rather than
    // being dropped. This is the whole point — it is what nuxt-email-renderer
    // deletes, and why responsive email is impossible there.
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
  // `attributeToStyle` (see node_modules/@maizzle/framework/dist/
  // transformers/attributeToStyle.js) hardcodes `${attr}: ${value}`
  // (colon-space) for every attribute it converts, with no format option,
  // and juice never re-touches an attribute on an element with no matching
  // CSS rule to reformat it. Without this step, the brief's own "converts
  // presentational attributes to styles" test — which asserts the
  // colon-less `"width:100%"` — cannot pass; this isn't optional
  // byte-shaving, it's required for that literal assertion. It does also
  // shave a byte per declaration along the way, consistent with lower.ts's
  // Gmail ~102KB clip-point concern.
  out = mapStyleAttrValues(out, (value) => value.replace(/:\s+/g, ":"));

  return out;
}
