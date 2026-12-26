import type { WellbeingSettings } from '../wellbeing'

export type WellbeingApi = {
  get: () => Promise<WellbeingSettings>
  save: (next: WellbeingSettings) => Promise<WellbeingSettings>
}

declare module './index' {
  interface IpcExtensions {
    wellbeing: WellbeingApi
  }
}
