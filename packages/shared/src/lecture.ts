export type LecturePage = {
  id: string
  channel: string
  playlist: string
  title: string
  description: string
  unlocked: boolean
  at: number | null
  playing: boolean
  transcript: string
}
export type LectureApi = {
  copy: (text: string) => Promise<void>
  capture: () => Promise<string>
  lecture: () => Promise<LecturePage | null>
  check: () => Promise<string>
  /** Unlock the open video on the owner's own approval, without Study AI. */
  approve: () => Promise<string>
}
declare module './ipc-ext/index' {
  interface IpcExtensions {
    lecture: LectureApi
  }
}
