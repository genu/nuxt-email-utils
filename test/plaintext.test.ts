import { describe, expect, it } from "vitest";
import { toPlaintext } from "../server/utils/email/plaintext";

describe("toPlaintext", () => {
  it("keeps visible text and drops tags", () => {
    expect(toPlaintext("<p>Base: 42150</p>")).toContain("Base: 42150");
    expect(toPlaintext("<p>Base: 42150</p>")).not.toContain("<p>");
  });

  // Pins the OUTCOME (no CSS leaks into the plaintext part), not the
  // `style: skip` selector: html-to-text drops <style>/<script> during its
  // own DOM walk before selectors are consulted, so this still passes even
  // with that selector removed. Coverage here is intentionally about the
  // resulting text, not about which line of plaintext.ts causes it.
  it("drops style blocks entirely", () => {
    expect(toPlaintext("<style>.p-2{padding:8px}</style><p>hi</p>")).not.toContain("padding");
  });

  it("renders a link as text plus its url", () => {
    const text = toPlaintext('<a href="https://stonegavel.com">Open</a>');
    expect(text).toContain("Open");
    expect(text).toContain("https://stonegavel.com");
  });

  it("separates table rows onto their own lines", () => {
    const text = toPlaintext("<table><tr><td>Base</td></tr><tr><td>Stress</td></tr></table>");
    expect(text.split("\n").filter(Boolean).length).toBeGreaterThan(1);
  });

  // Discriminates the `table: dataTable` selector specifically. html-to-text's
  // DEFAULT table handling concatenates every cell with no separator at all —
  // the two-column input below comes out as the single run "Base42150" — so
  // only `dataTable` can produce column-aligned cells on one line. Asserting
  // "label, whitespace, figure, on the same line" fails against the default.
  it("aligns table cells into columns rather than running them together", () => {
    const text = toPlaintext(
      "<table><tr><td>Base</td><td>42150</td></tr><tr><td>Stress</td><td>31000</td></tr></table>",
    );
    expect(text).toMatch(/^Base\s+42150$/m);
    expect(text).toMatch(/^Stress\s+31000$/m);
    expect(text).not.toContain("Base42150");
  });

  // Discriminates the `img: skip` selector. html-to-text's default img format
  // emits "<alt> [<src>]", so without the selector a tracking pixel or logo
  // would drop a raw URL into the middle of the plaintext part.
  it("omits images entirely instead of emitting their alt text and url", () => {
    const text = toPlaintext(
      '<p>before</p><img src="https://cdn.example.com/logo.png" alt="Logo"><p>after</p>',
    );
    expect(text).toContain("before");
    expect(text).toContain("after");
    expect(text).not.toContain("https://cdn.example.com/logo.png");
    expect(text).not.toContain("Logo");
  });
});
