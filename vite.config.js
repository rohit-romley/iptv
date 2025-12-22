import { defineConfig } from 'vite';

export default defineConfig({
  root: './',
  publicDir: 'public',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    strictPort: false,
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

