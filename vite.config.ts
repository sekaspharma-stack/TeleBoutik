import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const PGLITE_VIRTUAL_ID = 'virtual:pglite-assets';
const PGLITE_RESOLVED_ID = '\0' + PGLITE_VIRTUAL_ID;

function pgliteAssetsPlugin(): Plugin {
  let isBuild = false;
  const pgliteDist = path.resolve(process.cwd(), 'node_modules/@electric-sql/pglite/dist');
  const assetSpecs: Record<string, { file: string; contentType: string }> = {
    '/pglite-assets/postgres.wasm': { file: 'postgres.wasm', contentType: 'application/wasm' },
    '/pglite-assets/postgres.data': { file: 'postgres.data', contentType: 'application/octet-stream' },
  };

  const attachMiddleware = (middlewares: {
    use: (fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void;
  }) => {
    middlewares.use((req, res, next) => {
      const pathname = (req.url || '').split('?')[0];
      // Ensure postgres.data always carries a valid MIME type even if requested directly via /node_modules.
      if (pathname.endsWith('/pglite/dist/postgres.data')) {
        res.setHeader('Content-Type', 'application/octet-stream');
        next();
        return;
      }
      const spec = assetSpecs[pathname];
      if (!spec || (req.method !== 'GET' && req.method !== 'HEAD')) {
        next();
        return;
      }
      const fullPath = path.join(pgliteDist, spec.file);
      fs.stat(fullPath, (err, stat) => {
        if (err || !stat.isFile()) {
          next();
          return;
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', spec.contentType);
        res.setHeader('Content-Length', String(stat.size));
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.setHeader('Accept-Ranges', 'none');
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        const stream = fs.createReadStream(fullPath);
        stream.on('error', () => {
          if (!res.headersSent) res.statusCode = 500;
          res.end();
        });
        req.on('close', () => stream.destroy());
        stream.pipe(res);
      });
    });
  };

  return {
    name: 'pglite-assets-plugin',
    configResolved(config) {
      isBuild = config.command === 'build';
    },
    resolveId(id) {
      if (id === PGLITE_VIRTUAL_ID) return PGLITE_RESOLVED_ID;
      return null;
    },
    load(id) {
      if (id !== PGLITE_RESOLVED_ID) return null;
      if (isBuild) {
        return 'export const pgliteAssets = { wasmUrl: null, dataUrl: null };';
      }
      return 'export const pgliteAssets = { wasmUrl: "/pglite-assets/postgres.wasm", dataUrl: "/pglite-assets/postgres.data" };';
    },
    configureServer(server) {
      attachMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachMiddleware(server.middlewares);
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    pgliteAssetsPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'TeleBoutik POS',
        short_name: 'TeleBoutik',
        description: 'Gestion de boutique de téléphonie - POS, stock, finance',
        theme_color: '#0b6b68',
        background_color: '#f4f6f9',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        icons: [
          {
            src: '/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,wasm,data}'],
        maximumFileSizeToCacheInBytes: 12 * 1024 * 1024,
        // Polices Google mises en cache : l'interface garde sa typographie hors connexion.
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'google-fonts-styles' },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-files',
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
  },
  optimizeDeps: {
    exclude: ['@electric-sql/pglite', 'firebase'],
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          firebase: ['firebase/app', 'firebase/firestore'],
          charts: ['recharts'],
        },
      },
    },
  },
});
