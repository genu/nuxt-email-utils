import { describe, expect, it } from "vitest";
import { toPlaintext } from "../server/utils/email/plaintext";

describe("toPlaintext", () => {
  it("keeps visible text and drops tags", () => {
    expect(toPlaintext("<p>Base: 42150</p>")).toContain("Base: 42150");
    expect(toPlaintext("<p>Base: 42150</p>")).not.toContain("<p>");
  });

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
