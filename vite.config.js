import { defineConfig } from 'vite';
import legacy from '@vitejs/plugin-legacy';

export default defineConfig({
  root: './',
  publicDir: 'public',
  plugins: [
    legacy({
      targets: ['chrome 56'],
      modernPolyfills: true,
    }),
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    strictPort: false,
    host: true, // Allow external access
    allowedHosts: true, // Allow all hosts (local network, ngrok, etc.)
    proxy: {
      '/api': 'http://localhost:3000',
      '/stream': 'http://localhost:3000',
      '/vod': 'http://localhost:3000',
      '/playlist.m3u': 'http://localhost:3000',
      '/vod-playlist.m3u': 'http://localhost:3000',
      '/health': 'http://localhost:3000'
    }
  }
});
