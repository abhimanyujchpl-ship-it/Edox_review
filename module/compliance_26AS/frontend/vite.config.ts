import { defineConfig } from 'vite';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      'lucide-react': resolve(__dirname, '../../../platform/frontend/node_modules/lucide-react'),
      xlsx: resolve(__dirname, '../../../platform/frontend/node_modules/xlsx')
    }
  },
  server: {
    port: 4210,
    fs: {
      allow: ['..', '../../modules/Compliance_TDS', '../../platform/frontend']
    }
  }
});
