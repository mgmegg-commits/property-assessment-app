import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";

export default tseslint.config(
  // apps/v1-web and tests/v1-server hold v1's own code, copied unchanged by scripts/refresh-v1.sh.
  { ignores: ["**/dist/**", "**/node_modules/**", "playwright-report/**", "test-results/**", "apps/v1-web/**", "tests/v1-server/src/**", "tests/v1-server/tests/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  {
    // Scripts the browser runs on v1's page and the app's own pages.
    files: ["apps/server/public/**/*.js", "scripts/v1-pdf-entry.js"],
    languageOptions: { globals: { ...globals.browser } },
  },
);
