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
