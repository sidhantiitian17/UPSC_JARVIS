# Manual Windows update preparation (M16.7 first wave)

In a packaged Windows build, Settings → Platform status lets you check for a
newer stable JARVIS release. The existing component release links still open the
release pages only. The new check is opt-in on each click and fetches limited
metadata from the exact official GitHub repository over HTTPS, without redirects,
credentials or study data. If a matching uploaded Windows asset does not have
GitHub's SHA-256 digest, preparation is unavailable. No dependency or installer
is downloaded by this feature. The check expires after 15 minutes, including
when preparation takes longer. See [GitHub's release metadata API](https://docs.github.com/en/rest/releases/releases#get-the-latest-release).

1. Check for a release; if one is available, obtain the installer manually from
   the official release page. Keep a known-good installer separately.
2. Choose **Verify local installer and back up**. A native chooser reads only
   the selected EXE. Pick a local disk: this check rejects UNC, device and
   symlink paths but cannot reliably tell whether a drive letter is mapped.
   JARVIS checks length and bytes against the freshly checked release digest,
   then lets you confirm the existing full study copy of the profile active
   at export. Choose a private local ZIP destination, not a synced folder.
   If the backup leaves out files, fix that separately before updating.
3. The file is verified again after the backup. This is integrity against GitHub's
   release record, **not** a publisher signature or a guarantee that the file
   cannot change later. Verify the Windows publisher signature before any manual
   launch, and recheck if you move, replace or re-download the file. This screen
   never runs an installer, restarts JARVIS, or changes the active profile.

## Recovery plan

Keep the private ZIP and the previous trusted installer outside application
directories. Save any work before installing manually. If a software update fails,
stop rather than opening the same study database with an older binary. Follow
the release's documented recovery instructions for reinstalling a compatible
version. Use Settings → Privacy to restore the study copy into a separate location
and switch only after checking the result. The backup is unencrypted; keep it
private. Credentials, external state, and files the existing backup cannot read
are not guaranteed recoverable. This preflight does not prove installer downgrade,
data-schema compatibility across versions, or automatic rollback.

## Verification boundaries

The narrow tests use synthetic metadata, a fake lookup and backup, and local
non-executable fixture bytes. They do not call GitHub, download a release, make
a backup of a real profile, or install anything. This is not an automatic updater
and does not enable publisher signing, sidecar upgrades, artifact publishing, or
installer rollback. Real signed release and Windows packaged acceptance are
still needed before recommending this flow for a release.

## Wave 2: publisher trust and offline transaction fixtures

The active-profile identity is now checked before and after the local installer
read and private study export. A profile change blocks a preparation receipt;
a completed ZIP may still exist. This does not freeze study work or prove a
snapshot of every profile.

The signed-manifest validator is an internal main-process building block. Its
publisher trust root is a compile-time Ed25519 SPKI public key in
`signed-update-manifest.ts`. **This build has no such key.** It cannot verify a
real publisher signature. There is no key input through IPC, a downloaded
manifest or an environment variable, and the manual preparation screen continues
to distinguish SHA-256 integrity from publisher authenticity.

For a future signed release, the exact manifest encoding is UTF-8, compact JSON
with fields in this order: `schema_version` (1), `version` (stable SemVer),
`asset_name` (the matching JARVIS Windows installer), `size` (positive byte
count) and `sha256` (lowercase hexadecimal). There is no trailing newline. A
detached raw 64-byte Ed25519 signature covers those exact bytes. Verification
also binds the version, size and digest to the fresh official release record.
No private signing key exists in the repository and no release has been signed.

`signed-update-plan.ts` is a strictly offline simulation. It stores only small
non-executed fixture bytes, their signed manifests, tickets and opaque profile
identity in one bounded JSON journal. It stages a candidate only when a trusted
caller supplies a fresh recheck of exactly the same release and profile. A
changed/withdrawn release, expired check, downgrade, mismatched signature, or
corrupted fixture blocks the transaction. Fixture completion and explicit
fixture rollback affect journal data only. The temporary journal is synced and
replaced within a directory; tests interrupt before the rename and reopen a
tentative journal without completion, recovering the last validated fixture.
This establishes single-writer fixture process-interruption behavior, **not**
power-loss durability, tamper-resistant filesystem storage, Windows rename
guarantees or actual installer rollback.

No real staging/installation route is exposed. A production updater would
still require a separately reviewed pinned publisher key and signed official
artifacts (including a previous compatible release), a fresh release check at
each stage boundary, exact authenticated install/health receipts, safe
multiprocess locking and crash recovery, owner authorization and actual packaged
Windows restore/rollback tests. In particular, signed old bits alone do not
prove database backwards compatibility. Never open a newer database with an
older binary merely because this fixture journal demonstrated rollback.

### Windows path handling and diagnostic boundary

A Windows runner failed the unchanged ordinary local synthetic-file positive
assertion. Its log did not establish which native verification step refused
the path. An ordinary 8.3 temporary-directory alias is one possible cause:
textual `realpath` versus `resolve` equality is not sufficient to recognize
it. The verifier now allows a differing short-name component only after
checking every supplied and resolved path component with native nonzero
file identity, same device, expected directory/regular-file type and no
Node-detected links (including a Windows junction); the chain is checked
again after hashing. A cross-drive, sibling, changed depth, unknown identity
or detected link refuses. The exact size, open-handle identity, SHA-256 and
final file-identity checks still apply. This is not a full arbitrary NTFS
reparse-tag or hostile concurrent-local-actor audit; it does not authorize
execution. The original valid-byte assertion remains and includes a safe
classification to diagnose a future hosted refusal without logging paths,
file contents or digests. Synthetic short-alias and redirect tests exercise
the contract. Windows success requires a new hosted Windows run.
