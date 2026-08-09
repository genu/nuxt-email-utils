import { convert } from "html-to-text";

export function toPlaintext(html: string): string {
  return convert(html, {
    wordwrap: 80,
    selectors: [
      // Belt-and-braces, not the mechanism: html-to-text's own DOM walk
      // (recursiveWalk's `switch (elem.type)` in html-to-text.cjs) only
      // handles `case 'text'` and `case 'tag'`. domhandler gives <style>
      // (and <script>) a different elem.type, so they're dropped before
      // any selector/formatter ever runs, with or without this line. Kept
      // in case that internal behavior ever changes.
      { selector: "style", format: "skip" },
      { selector: "img", format: "skip" },
      { selector: "table", format: "dataTable" },
    ],
  });
}
