import type { MainsOcrPdfResult } from '@jarvis/shared'

export type OcrPhoto = Extract<MainsOcrPdfResult, { kind: 'photos' }>['images'][number]
type Raster = { jpeg: string; width: number; height: number }
const bound = 8 * 1024 * 1024

function dimensions(raw: string, type: OcrPhoto['media_type']): [number, number] {
  const b = (i: number): number => raw.charCodeAt(i)
  const u16 = (i: number): number => b(i) * 256 + b(i + 1)
  const u32 = (i: number): number => u16(i) * 65536 + u16(i + 2)
  if (
    type === 'image/png' &&
    raw.startsWith('\x89PNG\r\n\x1a\n') &&
    u32(8) === 13 &&
    raw.slice(12, 16) === 'IHDR'
  )
    return [u32(16), u32(20)]
  if (type === 'image/jpeg' && u16(0) === 0xffd8) {
    let i = 2
    while (i + 8 < raw.length && b(i++) === 255) {
      while (b(i) === 255) i++
      const marker = b(i++)
      const len = u16(i)
      if (len < 2 || i + len > raw.length || marker === 0xda || marker === 0xd9) break
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        if (len < 8) break
        return [u16(i + 5), u16(i + 3)]
      }
      i += len
    }
  }
  throw Error('Unsupported photo')
}

export async function rasterPhoto(photo: OcrPhoto): Promise<Raster> {
  if (!photo.base64 || photo.base64.length > Math.ceil(bound / 3) * 4) throw Error('Photo size')
  const raw = atob(photo.base64)
  const [w, h] = dimensions(raw, photo.media_type)
  if (!w || !h || w > 8192 || h > 8192 || w * h > 30_000_000) throw Error('Photo dimensions')
  const image = await createImageBitmap(
    new Blob([Uint8Array.from(raw, (x) => x.charCodeAt(0))], {
      type: photo.media_type
    })
  )
  try {
    if (!image.width || !image.height || image.width * image.height > 30_000_000)
      throw Error('Decoded photo dimensions')
    const ratio = Math.min(1, 1700 / Math.max(image.width, image.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.width * ratio))
    canvas.height = Math.max(1, Math.round(image.height * ratio))
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw Error('Photo rendering unavailable')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    const url = canvas.toDataURL('image/jpeg', 0.85)
    if (!url.startsWith('data:image/jpeg;base64,')) throw Error('JPEG rendering unavailable')
    return { jpeg: url.split(',')[1], width: canvas.width, height: canvas.height }
  } finally {
    image.close()
  }
}

export function rasterPdf(rasters: Raster[]): string {
  if (rasters.length < 1 || rasters.length > 3) throw Error('Page count')
  const children = rasters.map((_, i) => `${3 + 3 * i} 0 R`)
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${children.join(' ')}] /Count ${rasters.length} >>`
  ]
  rasters.forEach(({ jpeg, width, height }, i) => {
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1 ||
      width > 1700 ||
      height > 1700 ||
      jpeg.length > Math.ceil(bound / 3) * 4
    )
      throw Error('Raster limits')
    const w = Math.max(1, Math.round(width / 2))
    const h = Math.max(1, Math.round(height / 2))
    const page = 3 + 3 * i
    const commands = `q ${w} 0 0 ${h} 0 0 cm /Photo Do Q`
    const bytes = atob(jpeg)
    const hex = Uint8Array.from(bytes, (x) => x.charCodeAt(0))
    if (hex[0] !== 255 || hex[1] !== 216 || hex[2] !== 255) throw Error('Invalid raster')
    const encoded = Array.from(hex, (v) => v.toString(16).padStart(2, '0')).join('') + '>'
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Contents ${page + 1} 0 R ` +
        `/Resources << /XObject << /Photo ${page + 2} 0 R >> >> >>`,
      `<< /Length ${commands.length} >>\nstream\n${commands}\nendstream`,
      `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB ` +
        `/BitsPerComponent 8 /Filter [/ASCIIHexDecode /DCTDecode] /Length ${encoded.length} >>\n` +
        `stream\n${encoded}\nendstream`
    )
  })
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((object, i) => {
    const offset = pdf.length
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`
    if (pdf.length > bound) throw Error('PDF size')
    return offset
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  offsets.forEach((offset) => {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  })
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  if (pdf.length > bound) throw Error('PDF size')
  return btoa(pdf)
}
