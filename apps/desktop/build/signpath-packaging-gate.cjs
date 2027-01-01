// beforePack gate for electron-builder.signpath.yml only.
//
// The default electron-builder.yml still refuses every package
// (build/refuse-unverified-package.cjs) and the generic build:win /
// build:unpack / build:mac / build:linux scripts still refuse too. This gate
// is the single sanctioned exception: it opens only inside GitHub Actions
// when the manually dispatched Windows SignPath signing workflow sets
// JARVIS_SIGNPATH_BUILD=1 for its electron-builder step. That workflow fails
// closed before building when the SignPath secret/variables are absent,
// submits the unsigned installer to SignPath, verifies the signed result and
// never publishes a release. See docs/windows-signpath-signing.md.
//
// The flag is an accident guard, not a security boundary: the real controls
// are the workflow's environment reviewers/branch restriction and the
// SignPath signing policy.
module.exports = async function signpathPackagingGate() {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.JARVIS_SIGNPATH_BUILD !== '1') {
    throw new Error(
      'UPSC JARVIS packaging is only allowed in the manually dispatched ' +
        'SignPath signing workflow. Use the source-run app; see docs/windows-signpath-signing.md.'
    )
  }
}
