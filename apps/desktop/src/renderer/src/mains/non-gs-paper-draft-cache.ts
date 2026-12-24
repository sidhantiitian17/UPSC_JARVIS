/** One volatile non-GS answer editor; no file, storage, provider or backup persistence. */
export type PendingNonGsEditor = {
  paperId: string
  revision: number
  slotIndex: number
  savedAnswer: string
  text: string
}
let pending: PendingNonGsEditor | null = null

export function keepNonGsEditor(value: PendingNonGsEditor): void {
  pending = value.text !== value.savedAnswer && value.text.length <= 16_000 ? { ...value } : null
}
export function readNonGsEditor(): PendingNonGsEditor | null {
  return pending ? { ...pending } : null
}
export function clearNonGsEditor(): void {
  pending = null
}
