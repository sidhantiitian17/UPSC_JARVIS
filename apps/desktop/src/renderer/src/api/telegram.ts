import type { components } from '@jarvis/shared'
import { api } from './client'

type Schemas = components['schemas']
export type TelegramStatus = Schemas['TelegramStatus']
export type TelegramChat = Schemas['TelegramChat']
export type TelegramSearch = Schemas['TelegramSearch']
export type TelegramMaterial = Schemas['TelegramMaterial']
export type FileType = TelegramStatus['types'][number]

export const getTelegram = (): Promise<TelegramStatus> => api('GET', '/telegram/status')
export const setTelegramOptions = (types: FileType[], auto: boolean): Promise<TelegramStatus> =>
  api('PUT', '/telegram/options', { types, auto })
export const cancelTelegramSignIn = (): Promise<TelegramStatus> =>
  api('POST', '/telegram/login/cancel')

export const getTelegramChats = (): Promise<TelegramChat[]> =>
  api('GET', '/telegram/account-channels')
export const addTelegramChannel = (id: number): Promise<TelegramStatus> =>
  api('POST', '/telegram/channels', { id })
export const removeTelegramChannel = (id: number): Promise<TelegramStatus> =>
  api('DELETE', `/telegram/channels/${id}`)
export const checkTelegram = (): Promise<TelegramStatus> => api('POST', '/telegram/check')

export const getTelegramSearch = (): Promise<TelegramSearch | null> =>
  api('GET', '/telegram/finder')
export const searchTelegram = (topic: string): Promise<TelegramSearch> =>
  api('POST', '/telegram/finder', { topic })

export const getMaterial = (status: TelegramMaterial['status']): Promise<TelegramMaterial[]> =>
  api('GET', `/telegram/inbox?status=${status}`)
export const decideMaterial = (
  id: number,
  action: Schemas['TelegramDecision']['action']
): Promise<TelegramStatus> => api('POST', `/telegram/inbox/${id}`, { action })
export const getMaterialPreview = (id: number): Promise<Schemas['TelegramPreview']> =>
  api('GET', `/telegram/inbox/${id}/preview`)
