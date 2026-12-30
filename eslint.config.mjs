import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    // docs/ holds locked reference inputs (design mockups, the bundled design
    // system) — never app source, never linted. Built output + generated
    // files are excluded too. next-env.d.ts is committed but not edited/linted.
    // playwright-report/ and test-results/ are gitignored run evidence (SYS2)
    // whose bundled viewer JS otherwise floods `eslint .` with warnings.
    ignores: [
      ".next/**",
      "node_modules/**",
      "next-env.d.ts",
      "docs/**",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  {
    // D-PL1-c (PL1, 2026-12-21): the Supabase secret key is read by
    // src/lib/program-library/privileged.ts, and only the two server modules
    // that need it may import that module. D-PL1F-a (2026-12-24) adds one more
    // reader, src/lib/resend/notify-admins.ts, which hands nothing back.
    files: ["src/**/*.{ts,tsx,js,jsx,mjs}", "tests/**/*.{ts,tsx,js,mjs}", "scripts/**/*.{ts,js,mjs}"],
    // data.ts joined them with migration 0050: the member listing no longer
    // returns contact details, so the page reads them through the server.
    ignores: ["src/lib/program-library/file-access.ts", "src/lib/program-library/admin-actions.ts", "src/lib/program-library/data.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "(^|/)privileged(\\.[cm]?[jt]sx?)?$",
              message:
                "privileged.ts holds the Supabase secret key (D-PL1-c): only file-access.ts, admin-actions.ts and data.ts may import it.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/**/*.{ts,tsx,js,jsx,mjs}"],
    ignores: ["src/lib/program-library/privileged.ts", "src/lib/resend/notify-admins.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "MemberExpression[property.name='SUPABASE_SECRET_KEY']",
          message: "Only privileged.ts (D-PL1-c) and notify-admins.ts (D-PL1F-a) read SUPABASE_SECRET_KEY.",
        },
        {
          selector: "MemberExpression[property.value='SUPABASE_SECRET_KEY']",
          message: "Only privileged.ts (D-PL1-c) and notify-admins.ts (D-PL1F-a) read SUPABASE_SECRET_KEY.",
        },
      ],
    },
  },
];

export default eslintConfig;
