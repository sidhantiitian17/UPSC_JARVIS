export type LecturePage = {
  id: string
  channel: string
  playlist: string
  title: string
  description: string
  unlocked: boolean
}
export type LectureApi = {
  lecture: () => Promise<LecturePage | null>
  check: () => Promise<string>
}
declare module './ipc-ext/index' {
  interface IpcExtensions {
    lecture: LectureApi
  }
}
