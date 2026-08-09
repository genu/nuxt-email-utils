import postcss from "postcss";
import { formatHex, formatRgb, parse as parseColor } from "culori";
import resolveProps from "#maizzle/resolveProps";
import pruneVars from "#maizzle/pruneVars";

// Matches oklch(...) including one level of nested parens, e.g. calc() inside.
const OKLCH = /\boklch\([^()]*(?:\([^()]*\)[^()]*)*\)/gi;

export function lowerColors(css: string): string {
  return css.replace(OKLCH, (match) => {
    // CSS function names are case-insensitive but culori's parser is not, so
    // `OKLCH(...)` would otherwise fall through unconverted. Numbers, `%`, `/`
    // and `none` are all case-insensitive, so lowercasing is lossless here.
    const parsed = parseColor(match.toLowerCase());
    // Unparseable forms (relative color `oklch(from …)`, `calc()` inside a
    // channel) pass through untouched rather than being mangled. Tailwind
    // emits neither; see task-3-report.md.
    if (!parsed) return match;

    // formatHex drops alpha, so anything translucent goes out as rgba().
    const alpha = parsed.alpha ?? 1;
    const lowered = alpha < 1 ? formatRgb(parsed) : formatHex(parsed);
    return lowered ?? match;
  });
}

/**
 * Lowers Tailwind v4 output toward email-safe CSS: `resolveProps` inlines
 * custom properties into the rules that use them, `pruneVars` drops the
 * now-dead declarations, and `lowerColors` converts `oklch()` to hex/rgba.
 *
 * KNOWN GAPS — the output is NOT unconditionally email-safe. Several modern-CSS
 * constructs survive; the first two are pinned by tests in test/lower.test.ts so
 * they cannot regress silently. Tasks 4-6 build on this function; do not assume
 * more than this:
 *
 * 1. `color-mix()` survives, and this one loses colour. Tailwind compiles the
 *    `/N` opacity modifier to it — `text-red-700/50` emits
 *    `color: color-mix(in srgb, #c10007 50%, transparent)` plus an
 *    `@supports`-guarded `in oklab` variant, and NO plain-colour fallback.
 *    Outlook's Word engine supports neither form, so it drops both and the
 *    text renders in whatever colour it inherited — silent colour loss, the
 *    same failure class the `oklch()` conversion above exists to close.
 *    Trigger: any `/N` opacity modifier in a template. Avoid them for now.
 *    A reduction to `rgba()` is tractable (the inputs are already hex by this
 *    point, and `parse`/`formatRgb` are already imported) but is deliberately
 *    out of scope here. Note the `color-mix()` in the preflight `::placeholder`
 *    rule is NOT the same problem: it is preceded by `color: currentcolor`, so
 *    it degrades benignly.
 *
 * 2. One `var()` survives, for gradients only. `bg-gradient-to-r` emits
 *    `background-image: linear-gradient(var(--tw-gradient-stops))`; the
 *    `@property` supplying that name has no `initial-value`, and `resolveProps`
 *    removes `@property` rules, so nothing can resolve it. Low impact (CSS
 *    gradients are already unusable in Outlook), but it means `lowerCss` does
 *    not return var-free CSS for arbitrary utilities — only for the ones email
 *    can use anyway.
 *
 * 3. `calc()` survives into the inlined styles. Tailwind v4 emits spacing and
 *    line-height unevaluated (`padding: calc(0.25rem * 4)`,
 *    `line-height: calc(1.5 / 1)`) and `resolveProps` does not fold them, so
 *    they reach the inline `style` attribute. Outlook's Word engine has no
 *    `calc()` and drops the declaration outright — silent loss of padding and
 *    line-height on Windows Outlook. Both operands are literals by this stage,
 *    so this is constant-foldable in pure JS with no new dependency.
 *
 * 4. Media Queries Level 4 RANGE syntax survives. Tailwind v4 emits its
 *    responsive variants as `@media (width >= 48rem)`, not
 *    `@media (min-width: 48rem)`, and nothing here downlevels it. Range syntax
 *    has poor email-client support — Outlook.com, Yahoo and older Gmail need
 *    the `min-width:` form — so the preserved media block is not merely
 *    outranked by the inlined base utility (see transform.ts's note on
 *    inline-vs-selector specificity), it is also unparseable to a good share of
 *    the clients that would otherwise honour it. The pipeline's one responsive
 *    feature is therefore broken twice over. Downlevelling range syntax is
 *    exactly the `lightningcss` job this spike replaces; it is Milestone 2 work
 *    and is deliberately NOT done here.
 */
export async function lowerCss(css: string): Promise<string> {
  // `map: false` is a HARD REQUIREMENT on Workers, not a size optimisation.
  // Every postcss `process()`/`parse()` builds a `PreviousMap` (lib/input.js),
  // which scans the source for a `/*# sourceMappingURL=` annotation; if it
  // finds one it constructs a `SourceMapConsumer` from `source-map-js`, whose
  // `quickSort` calls `new Function("return " + SortTemplate)()` — banned in
  // workerd (`EvalError: Code generation from strings disallowed`) — and can
  // also reach `require('fs').readFileSync`. That `new Function` literal IS in
  // our shipped worker bundle today; it simply never fires, because the CSS we
  // feed postcss carries no annotation. A Milestone 2 theme.css or vendor
  // stylesheet with an inline sourcemap (ordinary bundler output) would 500 at
  // the edge. `PreviousMap`'s constructor returns immediately on
  // `opts.map === false`, making the path unreachable rather than merely
  // unreached. Keep this on BOTH postcss entry points — here and
  // transform.ts's `unwrapLayers`.
  const processed = await postcss([
    resolveProps(),
    pruneVars(),
  ]).process(css, { from: undefined, map: false });

  return lowerColors(processed.css);
}
