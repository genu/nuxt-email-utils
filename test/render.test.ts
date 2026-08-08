import { describe, expect, it } from "vitest";
import { renderTemplate, stripVueMarkers } from "../server/utils/email/render";
import Report from "../server/emails/Report.vue";

describe("stripVueMarkers", () => {
  it("removes vue fragment markers", () => {
    expect(stripVueMarkers("<p>a</p><!--[--><p>b</p><!--]-->")).toBe("<p>a</p><p>b</p>");
  });

  it("removes empty comment anchors left by v-if", () => {
    expect(stripVueMarkers("<p>a</p><!---->")).toBe("<p>a</p>");
  });

  it("preserves MSO conditional comments", () => {
    const mso = '<!--[if mso]><td>outlook</td><![endif]-->';
    expect(stripVueMarkers(mso)).toBe(mso);
  });
});

describe("renderTemplate", () => {
  it("renders props and loops with no vue markers", async () => {
    const html = await renderTemplate(Report, {
      address: "412 Ellsworth Ave",
      scenarios: [
        { name: "Base", profit: 42150 },
        { name: "Stress", profit: -8300 },
      ],
    });

    expect(html).toContain("412 Ellsworth Ave");
    expect(html).toContain("Base: 42150");
    expect(html).toContain("Stress: -8300");
    expect(html).not.toContain("<!--[-->");
    expect(html).toContain("text-red-700");
    expect(html).toContain("text-slate-800");
  });
});
