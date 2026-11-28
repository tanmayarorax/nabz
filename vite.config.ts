import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';
// Two pages: landing (/) and the app (/app). Vercel serves /app from app.html via cleanUrls.
export default defineConfig({
  // docs/ holds deck QA scripts that are plain Node, not vitest suites
  test: { exclude: ['docs/**', 'node_modules/**', 'video/**'] },
  build: { rollupOptions: { input: { main: resolve(import.meta.dirname, 'index.html'), app: resolve(import.meta.dirname, 'app.html') } } },
});
