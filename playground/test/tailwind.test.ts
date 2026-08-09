import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { compileCss, extractCandidates } from "../server/utils/email/tailwind";

const require = createRequire(import.meta.url);
const tailwindIndexCss = readFileSync(require.resolve("tailwindcss/index.css"), "utf8");
const themeCss = readFileSync(new URL("../server/assets/theme.css", import.meta.url), "utf8");

describe("extractCandidates", () => {
  it("collects classes from every class attribute, deduped and sorted", () => {
    const html = '<p class="p-2 text-sm"></p><p class="text-sm p-4"></p>';
    expect(extractCandidates(html)).toEqual(["p-2", "p-4", "text-sm"]);
  });

  it("returns an empty array when there are no classes", () => {
    expect(extractCandidates("<p></p>")).toEqual([]);
  });
});

describe("compileCss", () => {
  it("emits rules for the candidates it is given", async () => {
    const css = await compileCss({
      themeCss,
      tailwindIndexCss,
      candidates: ["p-2", "text-red-700"],
    });

    expect(css).toContain(".p-2");
    expect(css).toContain(".text-red-700");
  });

  it("resolves the project @theme block", async () => {
    const css = await compileCss({
      themeCss,
      tailwindIndexCss,
      candidates: ["text-brand"],
    });

    expect(css).toContain(".text-brand");
    expect(css).toContain("#ad8a3b");
  });

  it("omits utilities that were not requested", async () => {
    const css = await compileCss({
      themeCss,
      tailwindIndexCss,
      candidates: ["p-2"],
    });

    expect(css).not.toContain(".text-red-700");
  });

  it("rejects when the theme CSS imports a stylesheet loadStylesheet cannot resolve", async () => {
    await expect(
      compileCss({
        themeCss: '@import "not-tailwind";',
        tailwindIndexCss,
        candidates: ["p-2"],
      }),
    ).rejects.toThrow("not-tailwind");
  });
});
