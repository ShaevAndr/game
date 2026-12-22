import { fileURLToPath } from 'node:url';

export default {
  root: fileURLToPath(new URL('../../.local/unity-web/', import.meta.url)),
  server: {
    host: '127.0.0.1',
    port: 8092,
    strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:3001' },
  },
};
