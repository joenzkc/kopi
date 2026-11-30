import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'node:path';
import { mockApi } from './dev/mockApi';

export default defineConfig(({ command, mode }) => {
  const mockMode = command === 'serve' && mode === 'mock';
  return {
    plugins: [
      ...(mockMode ? [mockApi()] : []),
      react(),
      tailwindcss(),
      VitePWA({
        strategies: 'injectManifest',
        srcDir: 'src/client',
        filename: 'sw.ts',
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg', 'icon-maskable.svg', 'apple-touch-icon.png'],
        manifest: {
          name: 'Kopi',
          short_name: 'Kopi',
          description: 'Kopi: personal finance companion for Actual Budget, investments, schedules, and automated email imports',
          theme_color: '#0D0E11',
          background_color: '#0D0E11',
          display: 'standalone',
          orientation: 'portrait-primary',
          start_url: '/',
          scope: '/',
          icons: [
            { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
            {
              src: '/icon.svg',
              sizes: 'any',
              type: 'image/svg+xml',
              purpose: 'any',
            },
            {
              src: '/icon-maskable.svg',
              sizes: 'any',
              type: 'image/svg+xml',
              purpose: 'maskable',
            },
          ],
        },
        injectManifest: {
          globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
        },
        devOptions: {
          enabled: !mockMode,
          type: 'module',
        },
      }),
    ],
    resolve: {
      alias: {
        '@shared': path.resolve(__dirname, 'src/shared'),
        '@client': path.resolve(__dirname, 'src/client'),
      },
    },
    build: {
      outDir: 'dist/client',
      emptyOutDir: true,
      sourcemap: false,
    },
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: 'http://localhost:5008',
          changeOrigin: true,
        },
      },
    },
  };
});
