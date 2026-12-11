import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    watch: {
      ignored: ['**/.edith/**', '**/crypto/.venv/**', '**/crypto/data/**', '**/crypto/logs/**'],
    },
  },
  build: {
    outDir: 'dist/client',
    target: ['es2021', 'chrome105', 'safari15'],
  },
});
