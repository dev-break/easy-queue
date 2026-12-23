import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: import.meta.dirname,
  base: "/admin/",
  plugins: [react()],
  publicDir: false,
  // npm run dev:admin: интерфейс обновляется сразу, данные берутся с запущенного стенда.
  server: { port: 5199, proxy: { "/api": process.env.API_URL ?? "http://127.0.0.1:8787" } },
  build: {
    outDir: "../dist/client/admin",
    emptyOutDir: true,
  },
});
