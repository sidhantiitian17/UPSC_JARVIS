export type KeepChoicesApi = { now: () => Promise<void> }

declare module './index' {
  interface IpcExtensions {
    'keep-choices': KeepChoicesApi
  }
}
