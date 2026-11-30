import { defineConfig, minimal2023Preset } from "@vite-pwa/assets-generator/config"

// Generates the install icons (pwa-*.png, maskable, apple-touch, favicon.ico)
// at build time — see `pwaAssets` in vite.config.ts. The source is
// public/pwa-icon.svg: the white ticket mark on a rounded cobalt tile, which
// already leaves a margin, so the paddings below are smaller than the preset's.
// Maskable and Apple icons are cropped by the device, so they get the same
// cobalt behind the tile to make a full-bleed square; maskable keeps a little
// padding so the ticket stays inside the circular safe zone.
export default defineConfig({
  headLinkOptions: { preset: "2023" },
  preset: {
    ...minimal2023Preset,
    transparent: { ...minimal2023Preset.transparent, padding: 0 },
    maskable: { ...minimal2023Preset.maskable, padding: 0.1, resizeOptions: { background: "#1f52d6" } },
    apple: { ...minimal2023Preset.apple, padding: 0, resizeOptions: { background: "#1f52d6" } },
  },
  images: ["public/pwa-icon.svg"],
})
