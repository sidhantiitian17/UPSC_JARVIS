import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { Plugin } from 'vite'

const wasmDir = join(
  dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')),
  'wasm'
)
// The plain-JS builds: the renderer's CSP does not allow WebAssembly.
const DECODERS = ['jbig2_nowasm_fallback.js', 'openjpeg_nowasm_fallback.js']

/** PDF.js loads its scan decoders by fixed filename from one folder, so they cannot be hashed. */
export function pdfDecoders(): Plugin {
  return {
    name: 'jarvis-pdf-decoders',
    generateBundle() {
      for (const name of DECODERS)
        this.emitFile({
          type: 'asset',
          fileName: `pdfjs/${name}`,
          source: readFileSync(join(wasmDir, name))
        })
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0]
        const name = DECODERS.find((decoder) => path === `/pdfjs/${decoder}`)
        if (!name) return next()
        res.setHeader('Content-Type', 'text/javascript')
        res.end(readFileSync(join(wasmDir, name)))
      })
    }
  }
}
