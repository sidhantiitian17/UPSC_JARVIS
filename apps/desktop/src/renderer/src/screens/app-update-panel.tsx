import { useState } from 'react'
import type { UpdateCheck, UpdatePreparation } from '@jarvis/shared/src/ipc-ext/app-update'
import { Button } from '../components/ui/button'

const CHECK_TEXT = {
  current: 'No newer stable release was found.',
  unavailable: 'No verifiable stable Windows release is available right now.',
  unsupported: 'Release checks require a packaged Windows build with a stable version.',
  busy: 'Another update check or backup is already running.'
}

const PREP_TEXT = {
  check_required: 'Check for a release again before verifying the installer.',
  busy: 'Another update check or backup is already running.',
  cancelled: 'Preparation cancelled. Nothing was installed.',
  mismatch: 'The selected file did not match the release. Do not run it.',
  backup_failed: 'Could not confirm a saved study backup. Nothing was installed.',
  incomplete_backup:
    'The backup left some files out. Review your library and back up missing files before updating.',
  changed_after_backup:
    'A study backup was saved, but the installer could not be verified again. Do not run it.',
  expired_after_backup:
    'A study backup was saved, but the release check expired. Check again before running the installer.',
  profile_changed:
    'The active study profile changed. Check the profile and start preparation again.',
  profile_changed_after_backup:
    'A backup was saved, but the active profile changed. Review which profile was backed up before proceeding.'
}

export function AppUpdatePanel(): React.JSX.Element | null {
  const bridge = window.jarvis?.ext?.['app-update']
  const [check, setCheck] = useState<UpdateCheck | null>(null)
  const [prep, setPrep] = useState<UpdatePreparation | null>(null)
  const [busy, setBusy] = useState<'check' | 'prepare' | null>(null)
  if (!bridge || window.jarvis.platform !== 'win32') return null

  async function checkForUpdate(): Promise<void> {
    if (!bridge || busy) return
    setBusy('check')
    setCheck(null)
    setPrep(null)
    try {
      setCheck(await bridge.check())
    } catch {
      setCheck({ kind: 'unavailable' })
    } finally {
      setBusy(null)
    }
  }

  async function prepareUpdate(): Promise<void> {
    if (!bridge || busy || check?.kind !== 'available') return
    setBusy('prepare')
    setPrep(null)
    setCheck(null)
    try {
      setPrep(await bridge.prepare())
    } catch {
      setPrep({ kind: 'backup_failed' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="space-y-2 text-sm" aria-label="Manual Windows update preparation">
      <h3 className="font-medium">Prepare a manual JARVIS update</h3>
      <p className="text-xs text-muted">
        Checks GitHub when you ask. No study data is sent; no installer is downloaded or run.
      </p>
      <Button disabled={busy !== null} onClick={() => void checkForUpdate()}>
        {busy === 'check' ? 'Checking release…' : 'Check for JARVIS update'}
      </Button>
      {check?.kind === 'available' ? (
        <>
          <p role="status">
            JARVIS {check.version} is available. Use the release page above for the installer. Keep
            the last trusted installer separately.
          </p>
          {check.publisherTrustConfigured === false && (
            <p className="text-xs text-muted">
              No publisher trust key is configured. This flow checks file integrity only, not
              publisher signatures.
            </p>
          )}
          <Button disabled={busy !== null} onClick={() => void prepareUpdate()}>
            Verify local installer and back up
          </Button>
        </>
      ) : (
        check && <p role="status">{CHECK_TEXT[check.kind]}</p>
      )}
      {busy === 'prepare' && (
        <p role="status">Verifying the file and preparing the private backup…</p>
      )}
      {prep?.kind === 'verified_with_backup' ? (
        <div role="status" className="space-y-1">
          <p>
            JARVIS {prep.version} matched GitHub’s SHA-256. A private backup of the profile active
            at export was saved.
          </p>
          <p>
            Check the Windows publisher signature separately before running anything manually. Do
            not use a changed file.
          </p>
          <p>
            For study data recovery, use Settings → Privacy and your saved ZIP. Installer rollback
            is not automated or verified.
          </p>
        </div>
      ) : (
        prep && <p role="status">{PREP_TEXT[prep.kind]}</p>
      )}
    </section>
  )
}
