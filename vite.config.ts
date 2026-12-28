import { execFileSync } from 'node:child_process'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { version } from './package.json' with { type: 'json' }

const api = `http://127.0.0.1:${process.env.PORT ?? 4173}`

/** Le commit de cette version. L'image Docker se construit sans le dossier .git : elle le reçoit à part. */
function commit() {
  if (process.env.APLOMB_COMMIT !== undefined) return process.env.APLOMB_COMMIT
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

export default defineConfig({
  root: 'web',
  plugins: [react()],
  define: { __VERSION__: JSON.stringify(version), __COMMIT__: JSON.stringify(commit()) },
  build: { outDir: '../dist', emptyOutDir: true },
  server: { port: 5173, proxy: { '/api': api, '/files': api } },
})
