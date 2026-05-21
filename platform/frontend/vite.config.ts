import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    // Ensure linked module source under ../../modules uses the app's dependency copies.
    dedupe: ["react", "react-dom", "react-router-dom", "lucide-react", "xlsx"],
  },
  optimizeDeps: {
    include: ["react-router", "react-router-dom", "cookie", "xlsx"],
  },
  build: {
    commonjsOptions: {
      include: [/node_modules/],
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5013,
    strictPort: true,
    fs: {
      allow: ["..", "../../modules/Compliance_TDS", "../../module/compliance_26AS", "../../modules/tracker"]
    },
    proxy: {
      "/tracker-api": {
        target: "http://127.0.0.1:5101",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/tracker-api/, "/api")
      },
      "/api": {
        target: "http://127.0.0.1:8016",
        changeOrigin: true
      }
    }
  },
  preview: {
    host: "127.0.0.1",
    port: 5013,
    strictPort: true
  }
});


