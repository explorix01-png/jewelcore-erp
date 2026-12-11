import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Writes the list of built files and a content version into dist/sw.js, so the service worker
 * precaches the entire app (all lazy-loaded screens) and a new deploy installs as a new version.
 */
function jewelxServiceWorker() {
  return {
    name: 'jewelx-service-worker',
    apply: 'build',
    closeBundle() {
      const dist = path.resolve(__dirname, 'dist');
      const swPath = path.join(dist, 'sw.js');
      if (!fs.existsSync(swPath)) return;
      const files = [];
      const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else files.push(full);
        }
      };
      walk(dist);
      const hash = crypto.createHash('sha256');
      const urls = [];
      for (const file of files.sort()) {
        const rel = '/' + path.relative(dist, file).split(path.sep).join('/');
        if (rel === '/sw.js' || rel.endsWith('.map') ) continue;
        urls.push(rel);
        hash.update(rel).update(fs.readFileSync(file));
      }
      const version = hash.digest('hex').slice(0, 12);
      const sw = fs.readFileSync(swPath, 'utf8')
        .replace('__JX_VERSION__', version)
        .replace('/*__JX_PRECACHE__*/ []', JSON.stringify(['/', ...urls]));
      fs.writeFileSync(swPath, sw);
      console.log(`[jewelx-sw] precache ${urls.length + 1} files, version ${version}`);
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), jewelxServiceWorker()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
      '/uploads': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
});
