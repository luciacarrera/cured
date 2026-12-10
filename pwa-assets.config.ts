import { defineConfig, minimal2023Preset } from '@vite-pwa/assets-generator/config'

// Generates the app icons (PWA + iPad home screen) from public/icon.svg.
export default defineConfig({
  preset: {
    ...minimal2023Preset,
    // The icon already has a full-bleed background, so don't pad it with white.
    apple: { sizes: [180], padding: 0 },
    maskable: { sizes: [512], padding: 0 },
  },
  images: ['public/icon.svg'],
})
