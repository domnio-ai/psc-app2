import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'pdf-vendor': ['pdfjs-dist'],
        },
      },
    },
  },
  server: {
    proxy: {
      // Live report documents (Hocuspocus over WebSocket). The collab process
      // listens on 8010; e2e runs point COLLAB_PROXY_TARGET at another port.
      '/collab': {
        target: process.env.COLLAB_PROXY_TARGET || 'ws://127.0.0.1:8010',
        ws: true,
        rewrite: (path) => path.replace(/^\/collab\/?/, '/'),
      },
    },
    watch: {
      ignored: [
        "**/.app2-guard/**",
        "**/*-backup-*/**",
        "**/*-before-*/**",
        "**/data-recovery-backups/**",
        "**/diagnostics/**",
        "**/dist/**",
        "**/uploads/**",
        "**/*.log",
      ],
    },
    headers: {
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
    },
  },
})
