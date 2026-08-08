import { compile } from "tailwindcss";

const CLASS_ATTR = /class="([^"]*)"/g;

export function extractCandidates(html: string): string[] {
  const found = new Set<string>();

  for (const match of html.matchAll(CLASS_ATTR)) {
    for (const candidate of match[1].split(/\s+/)) {
      if (candidate) found.add(candidate);
    }
  }

  // Sorted so the list doubles as a stable cache key in index.ts.
  return [...found].sort();
}

export interface CompileCssOptions {
  themeCss: string;
  tailwindIndexCss: string;
  candidates: string[];
}

export async function compileCss(options: CompileCssOptions): Promise<string> {
  const { themeCss, tailwindIndexCss, candidates } = options;

  const compiler = await compile(themeCss, {
    base: "/",
    // No filesystem in a Worker. tailwindcss/index.css has no @import of its
    // own, so this resolves one id and never recurses.
    async loadStylesheet(id: string, base: string) {
      if (id === "tailwindcss" || id === "tailwindcss/index.css") {
        return { path: "tailwindcss/index.css", base, content: tailwindIndexCss };
      }
      throw new Error(`[email-kit] cannot resolve stylesheet import: ${id}`);
    },
  });

  return compiler.build(candidates);
}
