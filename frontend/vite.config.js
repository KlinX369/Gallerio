import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import process from 'node:process'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    devtools: { apply: 'serve' },
    plugins: [react()],
    server: {
      proxy: {
        '/api': {
          target: env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:5000',
          changeOrigin: false,
          configure(proxy) {
            proxy.on('error', (error, _request, response) => {
              if (response && !response.headersSent && typeof response.writeHead === 'function') {
                response.writeHead(503, { 'Content-Type': 'application/json' });
                response.end(JSON.stringify({
                  error: 'Gallerio backend is unavailable. Start it with "npm run dev" from the repository root.',
                  detail: error.code || error.name || 'ECONNREFUSED'
                }));
                return;
              }
              console.error('[vite] backend proxy unavailable:', error.code || error.message);
            });
          },
        },
      },
    },
  }
})
