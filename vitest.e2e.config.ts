import { defineConfig } from "vitest/config";

// Сквозные тесты: эмулятор Telegram <-> вебхук <-> воркер под wrangler dev.
export default defineConfig({
  test: { include: ["test/e2e/**/*.test.ts"], testTimeout: 30_000, hookTimeout: 90_000 },
});
