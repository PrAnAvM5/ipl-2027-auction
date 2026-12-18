import next from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const config = [
  ...next,
  ...nextTs,
  { ignores: [".next/**", "node_modules/**", "supabase/**", "playwright-report/**", "test-results/**"] },
  // The SQL test harness returns loosely typed rows on purpose; the app code stays strict.
  { files: ["tests/db/**"], rules: { "@typescript-eslint/no-explicit-any": "off" } },
];

export default config;
