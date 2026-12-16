import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    setupFiles: ["test/setup.ts"],
    // These integration tests spawn many Git processes; loaded Windows runners can exceed 5s.
    testTimeout: process.platform === "win32" && process.env.CI ? 20_000 : 5_000,
  },
});
