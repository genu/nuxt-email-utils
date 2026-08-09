// Nitro's `virtual` entries get no generated .d.ts, so the `#email-css` module
// declared in nuxt.config.ts (and mirrored by vitest.config.ts's plugin) is
// untyped without this. Same pattern as types/maizzle.d.ts.
declare module "#email-css" {
  export const tailwindIndexCss: string;
  export const themeCss: string;
}
