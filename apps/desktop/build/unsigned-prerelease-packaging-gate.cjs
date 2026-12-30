// beforePack gate for electron-builder.unsigned-prerelease.yml only.
//
// The default electron-builder.yml still refuses every package
// (build/refuse-unverified-package.cjs), the generic build:win /
// build:unpack / build:mac / build:linux scripts still refuse too, and the
// SignPath gate (build/signpath-packaging-gate.cjs) is untouched. This gate
// is the explicit owner-authorized exception for a clearly labelled UNSIGNED
// Windows pre-release: it opens only inside GitHub Actions when the
// windows-unsigned-prerelease CI job sets JARVIS_UNSIGNED_PRERELEASE_BUILD=1
// for its electron-builder step. That job asserts the installer is
// Authenticode NotSigned, renames it *-UNSIGNED-setup.exe and publishes it
// only as a GitHub pre-release titled UNSIGNED. It is not code-signed and
// must never be presented as a signed or stable release.
//
// The flag is an accident guard, not a security boundary: the real controls
// are who can push to the spark/windows-unsigned-prerelease branch and the
// job's branch condition.
module.exports = async function unsignedPrereleasePackagingGate() {
  if (
    process.env.GITHUB_ACTIONS !== 'true' ||
    process.env.JARVIS_UNSIGNED_PRERELEASE_BUILD !== '1'
  ) {
    throw new Error(
      'UPSC JARVIS unsigned pre-release packaging is only allowed in the ' +
        'windows-unsigned-prerelease CI job. Use the source-run app.'
    )
  }
}
