import { existsSync } from "node:fs";
import { defineConfig } from "vitest/config";

const setup = "tests/db/global-setup.ts";

export default defineConfig({
  test: {
    include: ["tests/db/**/*.test.ts"],
    globalSetup: existsSync(setup) ? [setup] : [],
    passWithNoTests: true,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
