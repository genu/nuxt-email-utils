import Report from "~~/server/emails/Report.vue";
import { renderTemplate } from "~~/server/utils/email/render";

export default defineEventHandler(async (event) => {
  const html = await renderTemplate(Report, {
    address: "412 Ellsworth Ave",
    scenarios: [
      { name: "Base", profit: 42150 },
      { name: "Conservative", profit: 11400 },
      { name: "Stress", profit: -8300 },
    ],
  });

  setHeader(event, "content-type", "text/html; charset=utf-8");
  return html;
});
