declare module "#maizzle/attributeToStyle" {
  export function attributeToStyle(html: string, attributes?: boolean | string[]): string;
}
declare module "#maizzle/inlineCss" {
  export function inlineCss(html: string, options?: Record<string, unknown>): string;
}
declare module "#maizzle/sixHex" {
  export function sixHex(html: string): string;
}
declare module "#maizzle/resolveProps" {
  const plugin: () => import("postcss").Plugin;
  export default plugin;
}
declare module "#maizzle/pruneVars" {
  const plugin: () => import("postcss").Plugin;
  export default plugin;
}
