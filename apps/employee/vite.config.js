import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const backendUrl = env.VITE_BACKEND_URL || 'http://localhost:5000';

  return {
    // EMPLOYEE_HTTP=1 serves plain http, for browsers that refuse the self-signed certificate (local testing only)
    plugins: [react(), ...(env.EMPLOYEE_HTTP ? [] : [basicSsl()])],
    // Own dependency cache, so the http and https servers can run side by side
    cacheDir: env.EMPLOYEE_HTTP ? 'node_modules/.vite-http' : undefined,
    server: {
      port: 3002,
      proxy: {
        '/api': {
          target: backendUrl,
          changeOrigin: true,
          xfwd: true,
          secure: false, // Don't verify API SSL cert since it's local HTTP
        },
        '/socket.io': {
          target: backendUrl,
          ws: true,
          changeOrigin: true,
          xfwd: true,
          secure: false,
        },
        '/uploads': {
          target: backendUrl,
          changeOrigin: true,
          xfwd: true,
          secure: false,
        },
      },
    },
  };
});
