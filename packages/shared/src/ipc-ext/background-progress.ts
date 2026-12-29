export type ProgressHistoryMap = Record<string, number>

export type BackgroundProgressApi = {
  loadHistory: () => Promise<ProgressHistoryMap>
  saveDuration: (kind: string, durationMs: number) => Promise<ProgressHistoryMap>
  watchClose: () => Promise<void>
}

declare module './index' {
  interface IpcExtensions {
    'background-progress': BackgroundProgressApi
  }
}
