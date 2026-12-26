export const APP_NAME = 'UPSC JARVIS'

/** Names of every top-level screen, in sidebar order (single source of truth for UI and tests). */
export const SCREENS = [
  'today',
  'study',
  'syllabus',
  'pyq',
  'mains',
  'ca',
  'interview',
  'browser',
  'insights',
  'mods',
  'agent',
  'settings'
] as const
export type ScreenId = (typeof SCREENS)[number]

export type {
  AgyBrainApi,
  ApiMethod,
  AntigravityStatusResult,
  ApiRequest,
  ApiResponse,
  BackupExportResult,
  BackupRestoreResult,
  CoachReminderApi,
  FocusApi,
  LocalDocumentInboxResult,
  MainsOcrPdfResult,
  PetApi,
  PhoneRevisionExportRequest,
  PhoneRevisionExportResult,
  SecretsApi,
  SidecarState
} from './ipc'
export type { components, paths } from './api'

export { extChannel, extFeature, type IpcExtensions } from './ipc-ext/index'
export * from './pet'
export * from './focus'
export * from './features'
export * from './wellbeing'
export * from './lecture'
export * from './quotes'
