/**
 * PDF.js options that let it draw CCITT, JBIG2 and JPEG 2000 scans with the decoders bundled in
 * the app's own `pdfjs/` folder (see pdf-decoders.vite.ts). Without them such pages are blank.
 */
export const scanDecoders = (): { useWasm: false; wasmUrl: string } => ({
  useWasm: false,
  wasmUrl: new URL('pdfjs/', window.document.baseURI).href
})
