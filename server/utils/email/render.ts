import { createSSRApp, type Component } from "vue";
import { renderToString } from "vue/server-renderer";

// Exactly Vue's own fragment/anchor markers. Deliberately NOT a general
// comment strip: `<!--[if mso]>` conditionals must survive to reach Outlook.
const VUE_MARKERS = /<!--\[-->|<!--\]-->|<!---->/g;

export function stripVueMarkers(html: string): string {
  return html.replace(VUE_MARKERS, "");
}

export async function renderTemplate(
  component: Component,
  props: Record<string, unknown>,
): Promise<string> {
  const html = await renderToString(createSSRApp(component, props));
  return stripVueMarkers(html);
}
