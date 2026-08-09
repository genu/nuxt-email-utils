import type { Component } from "vue";
import { themeCss, tailwindIndexCss } from "#email-css";
import { renderTemplate } from "./render";
import { compileCss, extractCandidates } from "./tailwind";
import { lowerCss } from "./lower";
import { applyTransforms } from "./transform";
import { toPlaintext } from "./plaintext";

export interface RenderedEmail {
  html: string;
  text: string;
}

// Module scope persists for the life of a Worker isolate, so steady-state
// traffic pays the Tailwind compile roughly once per isolate, not per send.
//
// The key is the candidate list ALONE — it omits themeCss/tailwindIndexCss,
// which are also compile inputs. Unobservable today because both are module
// constants baked in at build time, but it becomes a correctness bug (stale
// CSS served across themes) the moment Milestone 2 introduces per-template or
// per-tenant themes. Fold them into the key then.
//
// Unbounded on purpose for the spike: the key is derived from RENDERED output,
// so data-dependent `:class` bindings mean caller input drives key count (up to
// 2^N for N independent conditional classes) — a ceiling is needed regardless
// of how many templates exist. See task-6-report.md §8.
const cssCache = new Map<string, string>();

async function cssForCandidates(candidates: string[]): Promise<string> {
  const key = candidates.join(" ");
  const cached = cssCache.get(key);
  if (cached !== undefined) return cached;

  const css = await lowerCss(
    await compileCss({ themeCss, tailwindIndexCss, candidates }),
  );

  cssCache.set(key, css);
  return css;
}

export async function renderEmail(
  component: Component,
  props: Record<string, unknown>,
): Promise<RenderedEmail> {
  const rendered = await renderTemplate(component, props);
  const css = await cssForCandidates(extractCandidates(rendered));
  const html = applyTransforms(rendered, css);

  return { html, text: toPlaintext(html) };
}
