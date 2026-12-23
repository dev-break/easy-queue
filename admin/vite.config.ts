import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: import.meta.dirname,
  base: "/admin/",
  plugins: [react()],
  publicDir: false,
  build: {
    outDir: "../dist/client/admin",
    emptyOutDir: true,
  },
});
