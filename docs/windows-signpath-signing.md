# Windows SignPath signing pipeline

Status: prepared, not yet run. No installer has been signed through this
pipeline, and merging it publishes nothing. The generic packaging hold is
unchanged: `build:win`, `build:unpack`, `build:mac` and `build:linux` still
refuse, the default `electron-builder.yml` still refuses at `beforePack` and
keeps `publish: null`. The workflow below is the single sanctioned exception,
and it only ever produces a signed workflow artifact — never a GitHub release.
A release remains a separate owner decision after the clean-machine
acceptance checks in [packaged-sidecar.md](packaged-sidecar.md).

## How a run works

`.github/workflows/windows-signpath.yml` runs only when the owner dispatches
it manually (`workflow_dispatch`) from the default branch
(`claude/gallant-volta-orla5n`), inside the `windows-signing` environment.

1. **Preflight, fail-closed.** Before checkout or any build, the first step
   refuses unless the ref is the default branch and every SignPath value
   below is present. Missing configuration means a red run and no artifact.
2. **Stage and build.** The locked Python 3.12 sidecar is frozen exactly as
   in `windows-stage.yml`, the desktop app is typechecked and bundled, then
   electron-builder builds the unsigned NSIS x64 installer with
   `apps/desktop/electron-builder.signpath.yml` (which extends the default
   config and swaps the unconditional hold for
   `build/signpath-packaging-gate.cjs`, open only for this workflow's
   `JARVIS_SIGNPATH_BUILD=1` step) and `--publish never`.
3. **Unsigned check.** Exactly one `apps/desktop/dist/*.exe` must exist and
   its Authenticode status must be `NotSigned`; its SHA-256 goes to the run
   summary. It is uploaded as a workflow artifact with 3-day retention only
   so SignPath can fetch it. Do not distribute it.
4. **Sign.** `signpath/github-action-submit-signing-request` (pinned to a
   full commit SHA, like every action here) submits that artifact and waits
   for completion, downloading the signed result to `signed/`.
5. **Verify and keep.** Every returned `.exe` must report Authenticode
   `Valid`; signer and SHA-256 go to the run summary. The signed installer
   is uploaded as a workflow artifact with 30-day retention. There is no
   release step, by design and by the `tools/check-workflows.mjs` rules.

## One-time owner setup (before the first dispatch)

SignPath side:

- Add the predefined Trusted Build System *GitHub.com* to the SignPath
  organization and link it to the project; install the SignPath GitHub App
  on this repository.
- Create the project, a signing policy for release signing, and an artifact
  configuration. `actions/upload-artifact` stores a ZIP, so the artifact
  configuration root element must be `<zip-file>` containing the installer
  `.exe`.
- Decide and verify inner-binary coverage in that artifact configuration:
  this workflow signs what the configuration says. Whether the installed
  `UPSC-JARVIS.exe`, the uninstaller and the frozen sidecar executables are
  also signed (deep signing) is a SignPath configuration question that must
  be checked on the first signed artifact before any distribution claim.
- Create an API token for a user with submitter permission on that
  project/signing policy.

GitHub side (Settings → Environments → `windows-signing`):

- Required reviewers: the owner. Deployment branches: only
  `claude/gallant-volta-orla5n`.
- Environment secret `SIGNPATH_API_TOKEN` (the SignPath token above; never
  commit it or paste it in chat/Slack).
- Variables (environment or repository):
  `SIGNPATH_ORGANIZATION_ID`, `SIGNPATH_PROJECT_SLUG`,
  `SIGNPATH_SIGNING_POLICY_SLUG`, `SIGNPATH_ARTIFACT_CONFIGURATION_SLUG`.

Then dispatch **Windows SignPath signing** from the Actions tab on the
default branch and approve the environment deployment.

## Limits, stated plainly

- The `JARVIS_SIGNPATH_BUILD=1` gate flag is an accident guard, not a
  security boundary. The real controls are the environment reviewers and
  branch restriction, who can dispatch workflows, and the SignPath signing
  policy.
- This pipeline has not been run end-to-end: it cannot be until the setup
  above exists and the workflow is on the default branch. First run is the
  proof; check the unsigned/signed hashes, the signer identity, and the
  inner-binary coverage there.
- Signing does not replace the release checks in
  [packaged-sidecar.md](packaged-sidecar.md): independent payload/manifest
  review, full redistribution notices, clean-target install/upgrade/
  uninstall with study data preserved, and separate owner approval.
