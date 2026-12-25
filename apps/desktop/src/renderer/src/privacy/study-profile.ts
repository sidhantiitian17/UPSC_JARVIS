import type { StudyProfileApi, SwitchResult } from '@jarvis/shared/src/ipc-ext/study-profile'

/** Missing in a browser and in tests that do not need it. */
export function studyProfile(): StudyProfileApi | null {
  return window.jarvis?.ext?.['study-profile'] ?? null
}

export function formatSize(bytes: number): string {
  if (bytes < 1024 ** 2) return `${Math.ceil(bytes / 1024)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

export function switchMessage(result: SwitchResult): { text: string; problem: boolean } {
  switch (result.kind) {
    case 'restarting':
      return { text: 'JARVIS is restarting with the other database…', problem: false }
    case 'cancelled':
      return { text: 'Not switched. The same database stays in use.', problem: false }
    case 'busy':
      return { text: 'Another backup, restore or switch is still open.', problem: true }
    case 'unavailable':
      return { text: 'The local service is not ready. Try again in a moment.', problem: true }
    default:
      return {
        text: `Not switched. ${result.message ?? 'Choose a database that JARVIS restored.'}`,
        problem: true
      }
  }
}
