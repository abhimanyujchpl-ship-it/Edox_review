import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, __dirname, "");
  const platformApiProxyTarget = (env.VITE_PLATFORM_API_PROXY_TARGET || "http://127.0.0.1:8016").trim() || "http://127.0.0.1:8016";

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      // Ensure linked module source under ../../modules uses the app's dependency copies.
      alias: {
        react: path.resolve(__dirname, "node_modules/react"),
        "react-dom": path.resolve(__dirname, "node_modules/react-dom"),
        "react-router-dom": path.resolve(__dirname, "node_modules/react-router-dom"),
        "lucide-react": path.resolve(__dirname, "node_modules/lucide-react"),
        xlsx: path.resolve(__dirname, "node_modules/xlsx"),
      },
      dedupe: ["react", "react-dom", "react-router-dom", "lucide-react", "xlsx"],
    },
    optimizeDeps: {
      include: ["react-router", "react-router-dom", "cookie", "xlsx"],
    },
    build: {
      chunkSizeWarningLimit: 1000,
      commonjsOptions: {
        include: [/node_modules/],
      },
    },
    server: {
      host: "127.0.0.1",
      port: 5013,
      strictPort: true,
      fs: {
        allow: [
          "..",
          "../../modules/Compliance_TDS",
          "../../modules/compliance_tds",
          "../../module/compliance_26AS",
          "../../modules/tracker",
          "../../modules/gst portal",
        ]
      },
      proxy: {
        "/api/builder": {
          target: "http://127.0.0.1:5201",
          changeOrigin: true
        },
        "/tracker-api": {
          target: "http://127.0.0.1:5101",
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/tracker-api/, "/api")
        },
        "/api": {
          target: platformApiProxyTarget,
          changeOrigin: true
        }
      }
    },
    preview: {
      host: "127.0.0.1",
      port: 5013,
      strictPort: true
    }
  };
});
