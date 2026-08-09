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

  it("converts oklch regardless of case, since CSS function names are case-insensitive", () => {
    expect(lowerColors("a{color:OKLCH(50.5% 0.213 27.518)}")).toMatch(/a\{color:#[0-9a-f]{6}\}/);
  });

  it("passes unparseable oklch through untouched rather than mangling it", () => {
    const relative = "a{color:oklch(from #ad8a3b l c h)}";
    expect(lowerColors(relative)).toBe(relative);
  });
});

describe("lowerCss", () => {
  it("leaves no var() references in output", async () => {
    const css = await lowerCss(
      await compileCss({ themeCss, tailwindIndexCss, candidates: ["text-red-700", "p-2"] }),
    );

    // Case-insensitive: CSS function names are, so a `VAR(--x)` slipping
    // through must fail this too.
    expect(css).not.toMatch(/var\(--/i);
  });

  it("leaves no oklch() in output", async () => {
    const css = await lowerCss(
      await compileCss({ themeCss, tailwindIndexCss, candidates: ["text-red-700"] }),
    );

    // Case-insensitive: `not.toContain("oklch(")` would pass against an
    // implementation that let `OKLCH(` through, which is exactly the
    // regression the case handling in lowerColors exists to prevent.
    expect(css).not.toMatch(/oklch\(/i);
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

/**
 * These pin the two constructs lowerCss does NOT handle, so the next task
 * cannot assume a stronger guarantee than the one above actually establishes.
 * Both assert the CURRENT behaviour and neither describes DESIRED behaviour —
 * if a later change makes one of them fail, that is an improvement, and the
 * test should be replaced with the stronger assertion rather than patched.
 * See the KNOWN GAPS block on lowerCss in server/utils/email/lower.ts.
 */
describe("lowerCss known gaps", () => {
  it("KNOWN GAP: leaves color-mix() from /N opacity modifiers, with no plain-colour fallback", async () => {
    const css = await lowerCss(
      await compileCss({ themeCss, tailwindIndexCss, candidates: ["text-red-700/50"] }),
    );

    // Outlook's Word engine supports neither color-mix() form, drops both, and
    // renders the inherited colour instead — silent colour loss.
    expect(css).toContain("color-mix(");
    // The oklch inputs still lower correctly; it is only the wrapper that survives.
    expect(css).toContain("#c10007");
    expect(css).not.toMatch(/oklch\(/i);
  });

  it("KNOWN GAP: leaves one var() in gradient utilities, so output is not var-free in general", async () => {
    const css = await lowerCss(
      await compileCss({ themeCss, tailwindIndexCss, candidates: ["bg-gradient-to-r"] }),
    );

    // --tw-gradient-stops comes from an @property with no initial-value, and
    // resolveProps removes @property rules, so nothing can resolve it.
    expect(css).toContain("var(--tw-gradient-stops)");
  });
});
