import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  optimizeDeps: {
    include: ["react-router", "react-router-dom", "cookie"],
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
      allow: ["..", "../../modules/Compliance_TDS", "../../module/compliance_26AS"]
    },
    proxy: {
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


