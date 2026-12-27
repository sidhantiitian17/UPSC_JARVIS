/** The owner's own pictures for the looks, as data addresses. A missing one is left out. */
export type LookPictures = { emblem?: string; kaanch?: string; graphite?: string }
export type LookApi = { pictures: () => Promise<LookPictures> }

declare module './index' {
  interface IpcExtensions {
    look: LookApi
  }
}
