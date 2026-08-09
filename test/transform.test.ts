import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { compileCss } from "../server/utils/email/tailwind";
import { lowerCss } from "../server/utils/email/lower";
import { applyTransforms } from "../server/utils/email/transform";

const require = createRequire(import.meta.url);
const tailwindIndexCss = readFileSync(require.resolve("tailwindcss/index.css"), "utf8");
const themeCss = readFileSync(new URL("../server/assets/theme.css", import.meta.url), "utf8");

async function cssFor(candidates: string[]): Promise<string> {
  return lowerCss(await compileCss({ themeCss, tailwindIndexCss, candidates }));
}

describe("applyTransforms", () => {
  it("inlines compiled css onto matching elements", async () => {
    const out = applyTransforms('<p class="p-2">x</p>', await cssFor(["p-2"]));
    expect(out).toMatch(/<p[^>]*style="[^"]*padding/);
  });

  it("converts presentational attributes to styles", async () => {
    const out = applyTransforms('<table width="100%"><tr><td>x</td></tr></table>', "");
    // Whitespace after the colon is not part of the behaviour under test —
    // `attributeToStyle` hardcodes `${attr}: ${value}`. Asserting the literal
    // `width:100%` previously forced a whitespace-compaction pass to exist in
    // production code purely to satisfy this line.
    expect(out).toMatch(/width:\s*100%/);
  });

  it("expands three-digit hex to six", async () => {
    const out = applyTransforms('<p style="color:#fff">x</p>', "");
    expect(out).toContain("#ffffff");
  });

  it("keeps media queries in a style block instead of discarding them", async () => {
    const out = applyTransforms('<p class="md:text-lg">x</p>', await cssFor(["md:text-lg"]));
    expect(out).toContain("@media");
  });

  it("keeps class attributes so media query rules still match", async () => {
    const out = applyTransforms('<p class="md:text-lg">x</p>', await cssFor(["md:text-lg"]));
    expect(out).toContain('class="md:text-lg"');
  });

  it("preserves the responsive rule and its matching class together, not just either in isolation", async () => {
    const out = applyTransforms('<p class="md:text-lg">x</p>', await cssFor(["md:text-lg"]));
    // A chain that dropped the class but left @media (or vice versa) would
    // still pass the two assertions above independently; this requires both
    // the @media block (with its selector) and the class-bearing element to
    // survive in the same output, in the order the chain must produce them.
    expect(out).toMatch(/<style>[\s\S]*@media[\s\S]*md\\:text-lg[\s\S]*<\/style>[\s\S]*<p[^>]*class="md:text-lg"/);
  });

  it("removes the <style> tag entirely once everything inlinable has been inlined", async () => {
    // Locks in `removeStyleTags: true`. Without it, juice leaves the whole
    // leftover stylesheet (including every non-matching preflight rule)
    // sitting in <style> — unbounded payload growth that unwrapLayers alone
    // would not catch (it would still pass the "inlines" test above).
    const out = applyTransforms('<p class="p-2">x</p>', await cssFor(["p-2"]));
    expect(out).not.toContain("<style>");
  });

  it("leaves hex-shaped URL fragments and body text untouched", async () => {
    // color-shorthand-hex-to-six-digit's conv() matches (and lowercases) any
    // hex-shaped substring in a string, not just CSS colors. Applied to the
    // whole document it would corrupt a URL fragment like #Fee and body text
    // like an order ID — both are exactly hex-shaped. This must stay scoped
    // to style="..." attribute values only.
    const out = applyTransforms('<a href="https://ex.com/help#Fee">Order #A1B2C3</a>', "");
    expect(out).toContain('href="https://ex.com/help#Fee"');
    expect(out).toContain("Order #A1B2C3");
  });

  it("still expands three-digit hex in the legacy bgcolor/color attributes via sixHex", async () => {
    // Once expandShortHex is scoped to style="..." values, sixHex is back to
    // being the thing that covers this surface — verify the pair still
    // covers both.
    const out = applyTransforms('<td bgcolor="#fff">x</td>', "");
    expect(out).toContain('bgcolor="#ffffff"');
  });
});
