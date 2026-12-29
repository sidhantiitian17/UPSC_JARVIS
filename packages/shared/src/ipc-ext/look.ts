/** The owner's own pictures for the looks, as data addresses. A missing one is left out. */
export type LookPictures = { emblem?: string; kaanch?: string; graphite?: string }
/** What came of picking files: the pictures now there, and the picked files that were not used. */
export type AddedPictures = { pictures: LookPictures; unused: string[] }
export type LookApi = {
  pictures: () => Promise<LookPictures>
  /** Opens the file window. null when the owner cancels. */
  add: () => Promise<AddedPictures | null>
}

declare module './index' {
  interface IpcExtensions {
    look: LookApi
  }
}
