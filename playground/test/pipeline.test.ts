import { describe, expect, it, vi } from "vitest";
import { renderEmail } from "../server/utils/email";
import Report from "../server/emails/Report.vue";

// Counts real compileCss invocations so the isolate-scope memo in index.ts is
// verified by behaviour rather than by eyeballing the x-render-ms header.
// vi.hoisted is required because vi.mock's factory is hoisted above imports.
const { compileCalls } = vi.hoisted(() => ({ compileCalls: { n: 0 } }));

vi.mock("../server/utils/email/tailwind", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../server/utils/email/tailwind")>();
  return {
    ...actual,
    // Delegates to the real implementation — this counts, it does not stub.
    compileCss: (options: Parameters<typeof actual.compileCss>[0]) => {
      compileCalls.n += 1;
      return actual.compileCss(options);
    },
  };
});

const PROPS = {
  address: "412 Ellsworth Ave",
  scenarios: [
    { name: "Base", profit: 42150 },
    { name: "Stress", profit: -8300 },
  ],
};

describe("renderEmail", () => {
  it("produces inlined html with no vue markers, var(), or oklch()", async () => {
    const { html } = await renderEmail(Report, PROPS);

    expect(html).toContain("412 Ellsworth Ave");
    expect(html).toMatch(/style="[^"]*padding/);
    expect(html).not.toContain("<!--[-->");
    // Case-insensitive: CSS function names are case-insensitive, and
    // lowerColors passes forms it cannot parse through UNTOUCHED, so an
    // `OKLCH(from …)` would slip past a case-sensitive check. lower.ts's own
    // regex is /gi for exactly this reason.
    expect(html).not.toMatch(/var\(--/i);
    expect(html).not.toMatch(/oklch\(/i);
  });

  it("produces a plaintext part carrying the same figures", async () => {
    const { text } = await renderEmail(Report, PROPS);

    expect(text).toContain("412 Ellsworth Ave");
    expect(text).toContain("Base: 42150");
    expect(text).not.toContain("<td");
  });

  it("is deterministic across calls", async () => {
    const a = await renderEmail(Report, PROPS);
    const b = await renderEmail(Report, PROPS);

    expect(a.html).toBe(b.html);
  });

  it("memoizes compiled css per candidate set instead of recompiling per render", async () => {
    await renderEmail(Report, PROPS);
    const afterWarm = compileCalls.n;

    // Same candidates: must be served from the cache, compiling nothing.
    await renderEmail(Report, PROPS);
    expect(compileCalls.n).toBe(afterWarm);

    // A different candidate set must still be a real miss — otherwise the
    // assertion above could pass against a counter that never moves at all.
    // Report.vue's `:class` is data-dependent, so all-positive scenarios drop
    // `text-red-700` and produce a different key.
    await renderEmail(Report, { ...PROPS, scenarios: [{ name: "Base", profit: 1 }] });
    expect(compileCalls.n).toBe(afterWarm + 1);
  });
});
