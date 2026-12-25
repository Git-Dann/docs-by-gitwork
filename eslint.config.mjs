import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const eslintConfig = [
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    ignores: [
      "node_modules/**",
      // Claude Code creates a git worktree per session under .claude/worktrees —
      // a nested checkout of this repo inside itself. ESLint walked into them
      // and linted every file a second (and tenth) time, which is why a local
      // `npm run verify` reported ~28,000 errors and could not pass for anyone
      // with an active session, while CI stayed green: CI clones fresh and has
      // no worktrees. The errors were never in this codebase.
      ".claude/**",
      // Vendored upstream app — built by its own toolchain (vendor/bento/README.md).
      "vendor/**",
      ".next/**",
      ".next*/**",
      "out/**",
      "build/**",
      "next-env.d.ts",
      "**/* 2.ts",
      "**/* 2.tsx",
      "**/* 2.mts",
    ],
  },
  {
    rules: {
      // Rules for the React Compiler, which we don't run (§496). Each of these describes code that
      // works today and the compiler would skip; there were 277 when they arrived with Next 16.
      // Turn them back on as part of adopting the compiler. The rest of that set stays on.
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/refs": "off",
      "react-hooks/immutability": "off",
      "react-hooks/purity": "off",
      "react-hooks/preserve-manual-memoization": "off",
      "react-hooks/use-memo": "off",
      "react-hooks/globals": "off",
      // Ours are full page loads on purpose: signing in, switching business, starting a download.
      "@next/next/no-location-assign-relative-destination": "off",
      // A leading underscore marks a parameter or binding that is unused on purpose (a callback's
      // required position, a mock's signature). Everything else unused is still reported.
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
        },
      ],
    },
  },
];

export default eslintConfig;
