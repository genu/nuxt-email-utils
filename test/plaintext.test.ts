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
});
