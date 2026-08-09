import { convert } from "html-to-text";

export function toPlaintext(html: string): string {
  return convert(html, {
    wordwrap: 80,
    selectors: [
      { selector: "style", format: "skip" },
      { selector: "img", format: "skip" },
      { selector: "table", format: "dataTable" },
    ],
  });
}
