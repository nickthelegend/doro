import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      manifest: {
        name: 'Doro · the ticket is the payment',
        short_name: 'Doro',
        description: 'Fiber Network tickets with an offline door scanner.',
        theme_color: '#1a1517',
        background_color: '#1a1517',
        display: 'standalone',
        start_url: '/door',
        scope: '/',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff,woff2}'],
        // the browser Fiber node (~16 MB) is loaded on demand and never precached
        globIgnores: ['**/fiber-*.js'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        // only the door and the ticket wallet are served by the service worker when offline;
        // /e/* and /wallet always come from the network so they keep their COOP/COEP headers
        navigateFallback: '/index.html',
        navigateFallbackAllowlist: [/^\/door/, /^\/t$/, /^\/t\?/],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  build: { target: 'es2022', chunkSizeWarningLimit: 20_000 },
  server: {
    headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' },
  },
});
