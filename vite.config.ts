import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';
import { handleApiRequest } from './api-handlers.js';

/**
 * Middleware de desarrollo: expone la misma superficie de API que el servidor
 * de producción (server.js). La lógica vive en api-handlers.js (compartida).
 */
const apiPlugin = (): Plugin => ({
  name: 'saleshub-api',
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      try {
        const handled = await handleApiRequest(req, res, {
          backupsDir: path.resolve(__dirname, 'backups'),
          logFile: path.resolve(__dirname, 'andreani_error.log'),
          dataDir: path.resolve(__dirname, 'data'),
        });
        if (!handled) {
          next();
        }
      } catch (err) {
        next(err as Error);
      }
    });
  },
});

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), apiPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            'vendor-react': ['react', 'react-dom'],
            'vendor-icons': ['lucide-react'],
            'vendor-charts': ['recharts'],
            'vendor-geo': ['leaflet'],
            'vendor-utils': ['papaparse', 'html-to-image', 'jspdf'],
          },
        },
      },
    },
    server: {
      // data/ y backups/ están dentro de la raíz: el dev server no debe servirlos
      // (FEAT-ENTREGAS-001 BR-007). Los primeros patrones son los de Vite por defecto.
      fs: {
        deny: [
          '.env',
          '.env.*',
          '*.{crt,pem}',
          '**/.git/**',
          ...['data', 'backups'].map((dir) => `${path.resolve(__dirname, dir).split(path.sep).join('/')}/**`),
        ],
      },
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify: file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
