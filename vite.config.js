import { defineConfig } from 'vite';
import legacy from '@vitejs/plugin-legacy';

export default defineConfig({
  root: './',
  publicDir: 'public',
  plugins: [
    legacy({
      targets: ['chrome 56'],
      // The legacy (chrome 56 TV) build ships its own polyfills-legacy chunk.
      // Modern browsers do not need the extra ~108 kB polyfills chunk.
      modernPolyfills: false,
    }),
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // Split heavy third-party libs out of the app chunk so they cache
        // independently and the app bundle stays well under 500 kB.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('/node_modules/hls.js/')) return 'hls';
          if (id.includes('/node_modules/swiper/')) return 'swiper';
          return 'vendor';
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: false,
    host: true, // Allow external access
    allowedHosts: true, // Allow all hosts (local network, ngrok, etc.)
    proxy: {
      '/api': process.env.VITE_API_TARGET || 'http://localhost:3000',
      '/stream': process.env.VITE_API_TARGET || 'http://localhost:3000',
      '/vod': process.env.VITE_API_TARGET || 'http://localhost:3000',
      '/playlist.m3u': process.env.VITE_API_TARGET || 'http://localhost:3000',
      '/vod-playlist.m3u': process.env.VITE_API_TARGET || 'http://localhost:3000',
      '/health': process.env.VITE_API_TARGET || 'http://localhost:3000'
    }
  }
});
