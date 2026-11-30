import { defineConfig } from 'vite';

export default defineConfig(({ command }) => ({
  // GitHub project pages are hosted below /DON-T-JOIN-TEAM-THIP/. Keep local
  // development at / so the Arena live preview continues to work normally.
  base: command === 'build' ? '/DON-T-JOIN-TEAM-THIP/' : '/',
  server: {
    host: '0.0.0.0',
    allowedHosts: true,
  },
  preview: {
    host: '0.0.0.0',
    allowedHosts: true,
  },
  build: {
    chunkSizeWarningLimit: 650,
  },
}));
