export type UpdateCheck =
  | { kind: 'available'; version: string; publisherTrustConfigured?: boolean }
  | { kind: 'current' | 'unavailable' | 'unsupported' | 'busy' }

export type UpdatePreparation =
  | { kind: 'verified_with_backup'; version: string }
  | {
      kind:
        | 'check_required'
        | 'busy'
        | 'cancelled'
        | 'mismatch'
        | 'backup_failed'
        | 'incomplete_backup'
        | 'changed_after_backup'
        | 'expired_after_backup'
        | 'profile_changed'
        | 'profile_changed_after_backup'
    }

/** These methods take no URLs, paths, hashes or approval values from the page. */
export type AppUpdateApi = {
  check: () => Promise<UpdateCheck>
  prepare: () => Promise<UpdatePreparation>
}

declare module './index' {
  interface IpcExtensions {
    'app-update': AppUpdateApi
  }
}
