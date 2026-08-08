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

export async function lowerCss(css: string): Promise<string> {
  const processed = await postcss([
    resolveProps(),
    pruneVars(),
  ]).process(css, { from: undefined });

  return lowerColors(processed.css);
}
