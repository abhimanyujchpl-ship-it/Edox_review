import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  cacheDir: ".vite-cache",
  plugins: [react()],
  esbuild: false,
  optimizeDeps: {
    include: [
      "axios",
      "cookie",
      "lucide-react",
      "react",
      "react-dom",
      "react/jsx-dev-runtime",
      "react/jsx-runtime",
      "react-router",
      "react-router-dom",
      "set-cookie-parser",
    ],
  },
  resolve: {
    preserveSymlinks: true,
  },
  server: {
    host: "127.0.0.1",
    port: 5514,
    strictPort: true,
    hmr: {
      overlay: false,
    },
  },
});
