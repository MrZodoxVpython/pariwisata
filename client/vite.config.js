import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// Dev proxy target. Override with VITE_DEV_API_TARGET when the API runs on a
// different port (this project's server listens on 3001 by default — see
// server/.env.example and server/index.js).
const API_TARGET = process.env.VITE_DEV_API_TARGET || 'http://localhost:3001';

export default defineConfig({
  plugins: [react()],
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