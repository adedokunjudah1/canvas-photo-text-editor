import { defineConfig } from 'vite';

// Relative base so the built app also works from the APK asset folder (file://).
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
  },
});
