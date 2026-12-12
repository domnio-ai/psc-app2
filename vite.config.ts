import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

/** Origin of an absolute API URL (http://host:port/api -> http://host:port), else null. */
const originOf = (url: string | undefined) => {
  try {
    return url ? new URL(url).origin : null
  } catch {
    return null
  }
}

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env }
  return {
    plugins: [react()],
    resolve: {
      alias: {
        // The live report document schema is plain ESM shared with the backend.
        '@live-schema': fileURLToPath(new URL('./backend/src/live-documents/schema', import.meta.url)),
      },
      // The shared schema lives under backend/, which has its own node_modules. Resolve these
      // from the app root so the bundle holds exactly one copy of each: two copies of yjs or
      // @tiptap/pm break collaboration without an error.
      dedupe: [
        '@tiptap/core',
        '@tiptap/pm',
        '@tiptap/starter-kit',
        '@tiptap/extension-image',
        '@tiptap/extension-table',
        '@tiptap/extension-text-align',
        '@tiptap/extension-unique-id',
        '@tiptap/y-tiptap',
        'yjs',
        'y-prosemirror',
      ],
    },
    // Pre-bundled up front, in one pass: discovered later (the live editor imports y-tiptap
    // directly), Vite re-optimises and reloads the page mid-session.
    optimizeDeps: {
      include: [
        '@tiptap/y-tiptap',
        '@tiptap/extension-collaboration',
        '@tiptap/extension-collaboration-caret',
        'yjs',
      ],
    },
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
          target: env.COLLAB_PROXY_TARGET || 'ws://127.0.0.1:8010',
          ws: true,
          rewrite: (path) => path.replace(/^\/collab\/?/, '/'),
        },
        // Same-origin /api, as nginx serves it in production: document images are stored as
        // /api/documents/<id>/assets/<asset> and the API sends them with
        // Cross-Origin-Resource-Policy: same-origin. Targets the API that VITE_API_URL names.
        '/api': {
          target: env.API_PROXY_TARGET || originOf(env.VITE_API_URL) || 'http://127.0.0.1:8000',
          changeOrigin: false,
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
          "**/test-results/**",
          "**/*.log",
        ],
      },
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        Pragma: 'no-cache',
        Expires: '0',
      },
    },
  }
})
