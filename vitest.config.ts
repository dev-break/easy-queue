import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Тесты внутри настоящей среды Workers (workerd) с локальными D1 и KV.
export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations("migrations"),
          ENCRYPTION_KEY: "test-encryption-key-0123456789abcdef",
          PUBLIC_URL: "",
          LLM_DAILY_LIMIT_PER_CLIENT: "5",
          LLM_DAILY_LIMIT_PER_BUSINESS: "8",
        },
      },
    })),
  ],
  test: { include: ["test/worker/**/*.test.ts"] },
});
