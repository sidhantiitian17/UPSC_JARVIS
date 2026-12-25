import { expect, expectTypeOf, it } from 'vitest'
import {
  featureRequests,
  browserPreferences,
  extChannel,
  type IpcExtensions,
  type StudyBackupApi,
  type BackupRestoreResult,
  type BackupExportResult,
  type LiveFeedResult
} from './index'

it('reuses official repair and encodes question identifiers as one segment', () => {
  const body = { paper: 'csat', year: 2023 } as const
  expect(featureRequests.recover(body)).toEqual({
    method: 'POST',
    path: '/pyq/repair/booklet',
    body
  })
  expect(featureRequests.verify('a/b')).toEqual({
    method: 'POST',
    path: '/pyq/questions/a%2Fb/verify'
  })
})

it('requests opt-in refresh by source ID only', () => {
  expect(featureRequests.refresh('public', true)).toEqual({
    method: 'POST',
    path: '/current-affairs/refresh',
    body: { source_id: 'public', opt_in: true }
  })
  expectTypeOf<{ kind: 'blocked' }>().toMatchTypeOf<LiveFeedResult>()
  // @ts-expect-error no implicit refresh
  featureRequests.refresh('public')
})

it('requires consent and binds dictation to one privacy generation', () => {
  type Mic = IpcExtensions['interview-mic']
  expectTypeOf<Parameters<Mic['start']>>().toEqualTypeOf<
    [{ turnId: string; privacyGeneration: number; consent: true }]
  >()
  expectTypeOf<{ kind: 'denied' }>().toMatchTypeOf<Awaited<ReturnType<Mic['stop']>>>()
  expect(extChannel('interview-mic', 'stop')).toBe('ext:interview-mic:stop')
})

it('isolates external pages and exposes named controls only', () => {
  expect(browserPreferences).toEqual({
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false
  })
  expectTypeOf<keyof IpcExtensions['focus-browser']>().toEqualTypeOf<
    'open' | 'close' | 'resize' | 'onShorts' | 'breakTime'
  >()
})

it('leaves both backup file choices to native dialogs', () => {
  expectTypeOf<StudyBackupApi['exportStudyBackup']>().toEqualTypeOf<
    () => Promise<BackupExportResult>
  >()
  expectTypeOf<StudyBackupApi['restoreStudyBackup']>().toEqualTypeOf<
    () => Promise<BackupRestoreResult>
  >()
})
