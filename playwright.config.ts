import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 300_000,
  workers: 1,
  reporter: [["list"]],
  use: { viewport: { width: 1440, height: 900 } },
});
