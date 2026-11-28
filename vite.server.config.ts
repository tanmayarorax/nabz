import { defineConfig } from 'vite';
import { resolve } from 'node:path';
// Bundles the /api functions for the Docker server (server.mjs). Vercel builds them itself.
const api = ['assist', 'stt', 'tts', 'call/start', 'call/step', 'call/outbound'];
export default defineConfig({
  build: {
    ssr: true,
    outDir: 'dist-server',
    emptyOutDir: true,
    rollupOptions: { input: Object.fromEntries(api.map((n) => [n, resolve(import.meta.dirname, `api/${n}.ts`)])) },
  },
});
