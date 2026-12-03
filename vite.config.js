import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import process from "node:process";

export default defineConfig({
  plugins: [react()],
  define: {
    "import.meta.env.VITE_BUILD_ID": JSON.stringify((process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA)?.slice(0, 8) || "local"),
  },
  optimizeDeps: { entries: ["index.html"] },
});
