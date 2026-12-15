import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development, API and sign-in calls go to the backend on port 8080.
export default defineConfig({
  plugins: [react()],
  build: { outDir: '../backend/public', emptyOutDir: true, sourcemap: false },
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:8080', '/auth': 'http://localhost:8080' },
  },
});
