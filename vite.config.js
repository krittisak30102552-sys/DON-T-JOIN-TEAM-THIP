import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig(({ command }) => ({
  // GitHub project pages are hosted below /DON-T-JOIN-TEAM-THIP/. Keep local
  // development at / so the Arena live preview continues to work normally.
  base: command === 'build' ? '/DON-T-JOIN-TEAM-THIP/' : '/',
  plugins: [react(), tailwindcss()],
  server: {
    host: '0.0.0.0',
    allowedHosts: true,
  },
  preview: {
    host: '0.0.0.0',
    allowedHosts: true,
  },
  build: {
    chunkSizeWarningLimit: 850,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/three-mesh-bvh/')) return 'bvh-collision';
          if (id.includes('/node_modules/three/')) return 'three-engine';
          if (
            id.includes('/node_modules/react/') ||
            id.includes('/node_modules/react-dom/') ||
            id.includes('/node_modules/scheduler/')
          ) {
            return 'react-ui';
          }
        },
      },
    },
  },
}));
