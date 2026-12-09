import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// Dev proxy target. Override with VITE_DEV_API_TARGET when the API runs on a
// different port (this project's server listens on 3001 by default — see
// server/.env.example and server/index.js).
const API_TARGET = process.env.VITE_DEV_API_TARGET || 'http://localhost:3001';

// Absolute origin used by index.html (canonical link, og:url, og:image and the
// JSON-LD block). It must never be hardcoded: a deploy that inherits another
// site's domain sends every crawler and social preview to the wrong host.
// Vercel exposes VERCEL_PROJECT_PRODUCTION_URL / VERCEL_URL during the build,
// so a deploy resolves its own host without extra configuration.
function isPublicOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    const host = url.hostname;
    if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '::1') {
      return false;
    }
    return !/\.local$/.test(host);
  } catch (error) {
    return false;
  }
}

function siteOrigin() {
  const candidates = [
    process.env.SITE_URL,
    process.env.VITE_SITE_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : '',
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '',
    process.env.APP_BASE_URL,
  ];
  for (const candidate of candidates) {
    if (candidate && isPublicOrigin(candidate)) {
      return String(candidate).replace(/\/+$/, '');
    }
  }
  // No public origin known (plain local build): leave the placeholder empty so
  // the tags degrade to relative paths instead of pointing at a foreign domain.
  return '';
}

const SITE_ORIGIN = siteOrigin();

function siteOriginPlugin() {
  return {
    name: 'site-origin',
    transformIndexHtml(html) {
      return html.replaceAll('__SITE_ORIGIN__', SITE_ORIGIN);
    },
  };
}

export default defineConfig({
  plugins: [react(), siteOriginPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': API_TARGET,
    },
  },
});
