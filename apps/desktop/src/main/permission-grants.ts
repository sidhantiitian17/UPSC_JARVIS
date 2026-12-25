import type { WebContents } from 'electron'

export type GrantedPermission = 'microphone' | 'camera'
type Grant = {
  contents: WebContents
  permission: GrantedPermission
  active: () => boolean
  revoke: () => void
}
type MediaRequest = { mediaTypes?: readonly string[]; mediaType?: string }

export type PermissionGrants = {
  /** Allow one permission in one window while `active()` is true. Returns the function that ends it. */
  add: (contents: WebContents, permission: GrantedPermission, active: () => boolean) => () => void
  /** Whether live grants cover everything asked. The caller has checked window, frame, page and focus. */
  allows: (contents: WebContents, permission: string, request: MediaRequest) => boolean
}

const NEEDED: Record<string, GrantedPermission | undefined> = {
  audio: 'microphone',
  video: 'camera'
}

/** Default deny: without a live grant nothing is allowed. */
export function createPermissionGrants(): PermissionGrants {
  const grants = new Set<Grant>()

  function live(grant: Grant): boolean {
    try {
      if (grant.active() === true) return true
    } catch {
      // A feature that cannot say it is active is not active.
    }
    grant.revoke()
    return false
  }

  return {
    add(contents, permission, active) {
      const grant = { contents, permission, active, revoke }
      function revoke(): void {
        if (!grants.delete(grant)) return
        contents.removeListener('did-finish-load', revoke)
        contents.removeListener('render-process-gone', revoke)
        contents.removeListener('destroyed', revoke)
      }
      grants.add(grant)
      // The page that was granted access is gone after a reload or a crash.
      contents.once('did-finish-load', revoke)
      contents.once('render-process-gone', revoke)
      contents.once('destroyed', revoke)
      return revoke
    },
    allows(contents, permission, { mediaTypes, mediaType }) {
      const asked = mediaTypes ?? (mediaType ? [mediaType] : [])
      if (permission !== 'media' || asked.length === 0) return false
      return asked.every((type) => {
        const needed = NEEDED[type]
        return [...grants].some(
          (grant) => grant.contents === contents && grant.permission === needed && live(grant)
        )
      })
    }
  }
}
