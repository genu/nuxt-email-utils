import Report from "~~/server/emails/Report.vue";
import { renderEmail } from "~~/server/utils/email";

export default defineEventHandler(async (event) => {
  const props = {
    address: "412 Ellsworth Ave",
    scenarios: [
      { name: "Base", profit: 42150 },
      { name: "Conservative", profit: 11400 },
      { name: "Stress", profit: -8300 },
    ],
  };

  // The CSS cache lives at module scope, so only the FIRST request an isolate
  // serves pays the real cold cost — from the second request on, both numbers
  // below are warm-path numbers despite the labels. Read `cold` from a freshly
  // started worker only. NOTE: Date.now() is wall-clock, not CPU time, and
  // workerd's clock is deliberately coarse; these are indicative, not precise
  // — see task-6-report.md.
  const coldStart = Date.now();
  const { html, text } = await renderEmail(Report, props);
  const cold = Date.now() - coldStart;

  const warmStart = Date.now();
  await renderEmail(Report, props);
  const warm = Date.now() - warmStart;

  if (getQuery(event).format === "text") {
    setHeader(event, "content-type", "text/plain; charset=utf-8");
    return text;
  }

  setHeader(event, "content-type", "text/html; charset=utf-8");
  setHeader(event, "x-render-ms", `cold=${cold};warm=${warm}`);
  return html;
});
