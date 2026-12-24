/** At most one unsaved full-paper editor, process memory only. Never serialized or restored from backup. */
export type PendingPaperEditor = {
  paperId: string
  revision: number
  slotIndex: number
  savedAnswer: string
  text: string
}
let pending: PendingPaperEditor | null = null

export function keepPaperEditor(value: PendingPaperEditor): void {
  pending = value.text !== value.savedAnswer && value.text.length <= 16_000 ? { ...value } : null
}

export function readPaperEditor(): PendingPaperEditor | null {
  return pending ? { ...pending } : null
}

export function clearPaperEditor(): void {
  pending = null
}
