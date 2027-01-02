import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { brotliCompressSync, constants } from 'node:zlib'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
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

/** Le moteur de « Toucher » pèse 29 Mo, et cinq fois moins une fois compressé : le serveur envoie alors ce fichier-là. */
const squeeze: Plugin = {
  name: 'squeeze',
  apply: 'build',
  writeBundle({ dir }, bundle) {
    for (const file of Object.keys(bundle).filter((f) => f.endsWith('.wasm'))) {
      const full = path.join(dir!, file)
      fs.writeFileSync(`${full}.br`, brotliCompressSync(fs.readFileSync(full), { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } }))
    }
  },
}

export default defineConfig({
  root: 'web',
  plugins: [react(), squeeze],
  worker: { format: 'es' },
  // Trouvé seulement au premier usage de « Toucher », il ferait recharger la page, et perdre le dessin en cours.
  optimizeDeps: { include: ['onnxruntime-web/webgpu'] },
  define: { __VERSION__: JSON.stringify(version), __COMMIT__: JSON.stringify(commit()) },
  build: { outDir: '../dist', emptyOutDir: true },
  server: { port: 5173, proxy: { '/api': api, '/files': api } },
})
