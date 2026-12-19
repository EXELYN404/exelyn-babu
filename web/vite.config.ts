import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 12000,
    host: "0.0.0.0",
    allowedHosts: true,
    proxy: {
      "/api": { target: "http://127.0.0.1:12001", changeOrigin: true },
      "/exports": { target: "http://127.0.0.1:12001", changeOrigin: true },
      "/tts": { target: "http://127.0.0.1:12001", changeOrigin: true }
    }
  },
  build: {
    outDir: "dist",
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/lucide-react")) return "icons";
          if (id.includes("node_modules/react") || id.includes("node_modules/scheduler")) return "react";
          if (id.includes("node_modules/motion")) return "motion";
          if (id.includes("/src/components/design-for-ai/")) return "design-for-ai";
        }
      }
    }
  }
});
