import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// `pnpm dev` passes the port of the server on.
const server = `http://127.0.0.1:${process.env.PORT || 2012}`;

export default defineConfig({
  plugins: [
    tanstackRouter({
      target: 'react',
      autoCodeSplitting: true,
      routesDirectory: 'src/web/routes',
      generatedRouteTree: 'src/web/routeTree.gen.ts',
    }),
    react(),
    tailwindcss(),
  ],
  build: {
    outDir: 'dist/web',
    emptyOutDir: true,
    // A font inlined into the stylesheet is paid for by every page, where a
    // file is fetched only by a page that draws a character in its range.
    assetsInlineLimit: (file) => (file.endsWith('.woff2') ? false : undefined),
  },
  server: {
    // The server sends a browser back here after a sign-in (`WEB_ORIGIN` in
    // src/server/settings.ts), so another free port would not help.
    port: 2011,
    strictPort: true,
    // Written out, because the short form gives the server another host than the page has.
    proxy: { '/api': { target: server }, '/health': { target: server } },
  },
});
