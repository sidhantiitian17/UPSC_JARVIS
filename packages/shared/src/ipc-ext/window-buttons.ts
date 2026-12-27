export type WindowButton = 'close' | 'minimise' | 'full-size'
export type WindowButtonsApi = { press: (button: WindowButton) => Promise<void> }

declare module './index' {
  interface IpcExtensions {
    'window-buttons': WindowButtonsApi
  }
}
