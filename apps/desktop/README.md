# UPSC JARVIS desktop

An Electron application with React and TypeScript

## Recommended IDE Setup

- [VSCode](https://code.visualstudio.com/) + [ESLint](https://marketplace.visualstudio.com/items?itemName=dbaeumer.vscode-eslint) + [Prettier](https://marketplace.visualstudio.com/items?itemName=esbenp.prettier-vscode)

## Source-only setup

Use the repository root, a normal user account, Node 22+, the pinned pnpm
10.28.0, Python 3.12 and uv. Start with an isolated profile and no model key.
Install the locked dependencies only after approving any required downloads.
On Windows PowerShell from the root:

```powershell
pnpm install --frozen-lockfile
if ($LASTEXITCODE -ne 0) { throw "Dependency installation failed" }
Push-Location apps/sidecar
uv sync --locked --python 3.12
$uvCode = $LASTEXITCODE
Pop-Location
if ($uvCode -ne 0) { throw "Sidecar synchronization failed" }
$env:UV_OFFLINE = "1"
$env:UV_NO_SYNC = "1"
$testProfile = Join-Path $env:LOCALAPPDATA ("UPSC-JARVIS-Owner-Test-" + [Guid]::NewGuid().ToString("N"))
pnpm --filter desktop build
if ($LASTEXITCODE -ne 0) { throw "Desktop build failed" }
pnpm --filter desktop exec electron . "--user-data-dir=$testProfile"
```

This source-run procedure is an owner-device test, not a verified Windows installer.
It does not migrate an earlier profile or promise offline network isolation.

### Source build and packaging hold

The product is UPSC JARVIS (`com.upscjarvis.app`, Windows executable basename
`UPSC-JARVIS.exe`); the former placeholder updater is disabled. Generic
`build:win`, `build:unpack`, `build:mac` and `build:linux` commands deliberately
refuse unverified packages. Do not disable this hold to generate an artifact.

The Windows x64 static stage is exactly `config`, `jarvis-sidecar`, `notices`
and `build-info.json`. For an independently reviewed external manifest, use the
sidecar environment's `python -m jarvis.packaging_preflight` with `--target-os
windows --arch x64 --expected-manifest <reviewed manifest>` and the independently
pinned `--manifest-sha256` and `--source-commit` values; `--copied-root` checks a
separate copied payload tree. This checks static byte consistency, not executable
provenance, signing, licensing completeness or installation. No real standalone
binary has been built or proven. Keep private staging out of Git. Physical clean
install, sidecar start/stop, offline relaunch and uninstall acceptance remain pending.

### Preview a local document inbox

In Settings, open **Local document inbox**. Save only PDFs that you own or
have permission to use locally into a dedicated, non-synced local folder. Confirm the rights
checkbox, then choose the folder and start preview. File names and sizes refresh
roughly every 15 seconds while Settings is visible and focused. Stop, uncheck
the rights box, or leave Settings to end the session. A replaced folder also
ends the session; choose it again to resume. No folder or preview is retained.
Unchanged files are not reopened by foreground polling. Stop and choose the
folder again to force a fresh read. Use a dedicated small folder: when the
preview reports a limit, some newly saved files may be outside the scan.

The scan is non-recursive, limited to 128 immediate directory entries and
24 distinct PDFs, with a 16 MiB per-file and 64 MiB per-scan read budget. It
does not follow links, parse the PDF, add documents to the library or send
anything to an AI provider. This is not a Telegram or cloud sync connector.
A PDF signature check is not a guarantee that a document is valid or safe.
Folder identity checks are a best-effort safety measure for normal local use,
not an atomic confinement guarantee against a hostile process replacing paths.
Do not choose folders controlled by other users or untrusted processes.

### Upstream document converter source (candidate, not running)

The original production source of [Ontology Anything / oa-convert](https://github.com/gogoymh/ontology-anything)
by Minhyeong Yu, pinned at `23f64a2c986e772e331168e204ef5b048a91cb8d`, is retained
without modification in [third_party/ontology-anything](../../third_party/ontology-anything/README.md).
Apache-2.0 and Adobe CMap BSD licensing notices accompany the imported files.
`python third_party/ontology-anything/verify_vendor.py` from the repository root
checks source integrity. JARVIS does not run the upstream cloud extraction engine.
The provisional DOCX boundary is fixture-tested only; actual Rust compilation,
transitive licensing review, runtime isolation, owner file chooser and real document
conversion are not yet verified. Existing study tracking continues to use its own
checked SQLite receipts, not inferred ontology facts.
