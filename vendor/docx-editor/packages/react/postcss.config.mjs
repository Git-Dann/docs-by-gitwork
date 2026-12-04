/*
 * PostCSS for the vendored editor build ONLY.
 *
 * ⚠️ NOT upstream: added by Foundry (§224). Upstream keeps this at the monorepo root, which here
 * means PostCSS resolves `tailwindcss` UP into Foundry's own — and Foundry is on v4, where the
 * PostCSS plugin moved to `@tailwindcss/postcss`, so the build died with "trying to use
 * tailwindcss directly as a PostCSS plugin". Sitting beside the package, the same plugin NAMES
 * resolve to the v3 that npm nested here for it.
 */
export default {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
  },
};
