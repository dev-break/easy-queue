/** Готовит dist для запуска на своём сервере из той же сборки воркера, что уходит в Cloudflare. */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readD1Migrations } from "@cloudflare/vitest-plugin";
import { build } from "esbuild";

const root = join(import.meta.dirname, "..");
const out = join(root, "dist/self-host");

execFileSync(join(root, "node_modules/.bin/wrangler"), ["deploy", "--dry-run", "--outdir", "dist/worker"], {
  cwd: root,
  stdio: ["ignore", "ignore", "inherit"],
  env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
});
await build({
  entryPoints: [join(root, "self-host/server.ts")],
  outfile: join(out, "server.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  external: ["miniflare"],
});

const config = JSON.parse(readFileSync(join(root, "wrangler.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, ""));
writeFileSync(
  join(out, "app.json"),
  JSON.stringify({
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    vars: config.vars,
    cron: config.triggers.crons[0],
    // SQL заранее разбит на отдельные запросы тем же кодом, что и у Wrangler.
    migrations: await readD1Migrations(join(root, "migrations")),
    seed: (await readD1Migrations(join(root, "seed"))).flatMap((m) => m.queries),
  }),
);
