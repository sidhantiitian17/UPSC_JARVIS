import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rasterPdf } from '../renderer/src/mains/ocr-photo-pdf.ts'

test('ordered raster PDF uses exact byte offsets and refuses oversized dimensions', () => {
  const first = { width: 200, height: 300, jpeg: '/9j/AA==' }
  const pdf = atob(rasterPdf([first, { ...first, width: 400, height: 600 }]))
  assert.match(pdf, /\/Kids \[3 0 R 6 0 R\]/)
  assert.ok(pdf.indexOf('/Width 200 /Height 300') < pdf.indexOf('/Width 400 /Height 600'))
  const offset = Number(/startxref\n(\d+)/.exec(pdf)[1])
  const records = pdf.slice(offset).split('\n').slice(3, 11)
  for (const [i, row] of records.entries()) {
    assert.ok(pdf.slice(Number(row.slice(0, 10))).startsWith(`${i + 1} 0 obj`))
  }
  assert.throws(() => rasterPdf([{ ...first, width: 100000 }]))
  assert.throws(() => rasterPdf([]))
})
