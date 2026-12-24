/** Marks text of a scanned book, so a machine reading is never taken for the book's own words. */
export function TextOrigin({
  chunk
}: {
  chunk: { text_source?: 'ocr' | 'owner' | null; confidence?: number | null }
}): React.JSX.Element | null {
  if (!chunk.text_source) return null
  const label =
    chunk.text_source === 'owner'
      ? 'Your corrected text'
      : chunk.confidence == null
        ? 'OCR text'
        : `OCR text · confidence ${Math.round(chunk.confidence)}%`
  return (
    <span className="ml-2 whitespace-nowrap rounded border border-line px-1.5 text-xs text-muted">
      {label}
    </span>
  )
}
