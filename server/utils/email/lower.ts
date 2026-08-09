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
 * KNOWN GAPS — the output is NOT unconditionally email-safe. Two constructs
 * survive, both pinned by tests in test/lower.test.ts so they cannot regress
 * silently. Tasks 4-6 build on this function; do not assume more than this:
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
 */
export async function lowerCss(css: string): Promise<string> {
  const processed = await postcss([
    resolveProps(),
    pruneVars(),
  ]).process(css, { from: undefined });

  return lowerColors(processed.css);
}
