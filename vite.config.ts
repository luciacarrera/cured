import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig(({ mode }) => ({
  // Served from https://luciacarrera.github.io/cured/ on GitHub Pages.
  base: '/cured/',
  plugins: [
    react(),
    tailwindcss(),
    // Installable app (iPad "Add to Home Screen", desktop Chrome/Edge "Install") that works offline.
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'apple-touch-icon-180x180.png', 'icon.svg'],
      manifest: {
        name: 'Cured',
        short_name: 'Cured',
        description: 'Design press-on nails and download them as a print-ready STL.',
        display: 'standalone',
        orientation: 'any',
        theme_color: '#eef7ff',
        background_color: '#eef7ff',
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // The preview should revalidate its HTML so testers see the latest build.
        navigateFallback: mode === 'pages-preview' ? null : 'index.html',
        // App code, fonts, the nail model and the hands illustration all work offline.
        globPatterns: mode === 'pages-preview'
          ? ['**/*.{js,css,ico,png,svg,webp,woff2,stl}']
          : ['**/*.{js,css,html,ico,png,svg,webp,woff2,stl}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      },
    }),
  ],
  server: {
    proxy: {
      '/api/scale': 'http://127.0.0.1:8792',
    },
    watch: {
      // Reference files dropped in the project root (images, Rhino files, temp
      // files mid-save) shouldn't be watched — a locked temp file crashes Vite on Windows.
      ignored: ['**/*.~tmp', '**/*.3dm', '**/*.3dmbak', '**/*_embedded_files/**', '*.{jpg,jpeg,png,webp}'],
    },
  },
}))
