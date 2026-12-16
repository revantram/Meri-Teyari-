import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const configDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ command }) => {
  return {
    // Use '/' during Vite dev server so module/public resolution never misbehaves,
    // and './' on production builds for GitHub Pages subpaths, Vercel, and Android WebView.
    base: command === 'build' ? './' : '/',
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: false,
        manifestFilename: 'manifest.json',
        includeAssets: [
          'apple-touch-icon.png',
          'icon.svg',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
        ],
        manifest: {
          id: './',
          name: 'मेरी तैयारी • MCQ Prep',
          short_name: 'मेरी तैयारी',
          description:
            'राजस्थान प्रतियोगी परीक्षाओं (RPSC/RSSB) एवं पशुधन सहायक (LSA) के लिए करंट अफेयर्स, राजस्थान जीके, नोट्स और MCQ अभ्यास वेब ऐप।',
          start_url: './',
          scope: './',
          display: 'standalone',
          background_color: '#FDFBF7',
          theme_color: '#1E40AF',
          orientation: 'portrait-primary',
          lang: 'hi',
          icons: [
            {
              src: './pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: './pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: './pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          globPatterns: [
            '**/*.{html,css,ico,png,svg,woff,woff2}',
            'assets/*.js',
            'app.js',
            'ios_pdf_engine.js',
            'parser.js',
            'notes_module.js',
            'special_info_seed.js',
          ],
          globIgnores: ['**/initial_data.js', '**/notes/**', '**/bundles/**'],
          ignoreURLParametersMatching: [/^v$/],
          navigateFallback: 'index.html',
          navigateFallbackDenylist: [/^\/api\//, /\/[^/?]+\.[^/?]+$/],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/(?:firestore|identitytoolkit|securetoken)\.googleapis\.com\/.*/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /initial_data\.js(\?.*)?$/i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'mt-seed-data-cache',
                expiration: {
                  maxEntries: 2,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /\/(notes|bundles)\/.*\.json(\?.*)?$/i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'mt-study-notes-cache',
                expiration: {
                  maxEntries: 60,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/docs\.google\.com\/document\/d\/.*\/export/i,
              handler: 'NetworkFirst',
              options: {
                cacheName: 'mt-google-docs-cache',
                networkTimeoutSeconds: 4,
                expiration: {
                  maxEntries: 30,
                  maxAgeSeconds: 60 * 60 * 24 * 7,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(configDir, 'dist');
          const srcAssets = path.resolve(configDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
          // Never bundle uploaded chat screenshots into production dist/ or APK assets
          const aiStudioDir = path.resolve(distDir, 'assets/aistudio');
          if (fs.existsSync(aiStudioDir)) {
            for (const entry of fs.readdirSync(aiStudioDir)) {
              if (/^Screenshot_/i.test(entry)) {
                fs.rmSync(path.join(aiStudioDir, entry), { force: true });
              }
            }
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(configDir, '.'),
      },
    },
    server: {
      // Allow preview proxy hostnames (required in Vite 6+/8+ when proxied in AI Studio)
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
