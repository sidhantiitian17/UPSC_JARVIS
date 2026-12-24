# Optional, isolated hosted converter proof (not a runtime)

The separate workflow **Optional oa-convert synthetic hosted proof** is
manual-dispatch or a push to the single dedicated branch
`dot/ontology-converter-proof-20261224` on GitHub Actions. It is not a required application
gate; there is no upload, published binary or production adapter. GitHub
may require the workflow file to exist on the default branch before it can
be manually dispatched; the named proof-branch push trigger allows a
separate reviewed run without changing the default branch. Source verifier and offline orchestration tests
can be run independently without Rust or network:

```sh
python third_party/ontology-anything/verify_vendor.py
python tools/oa_convert_ci.py plan
python -m unittest discover -s tools -p test_oa_convert_ci.py
```

The pinned upstream lock (SHA-256
`ed97e8fd9f2465579ef2ffd67819c33e6b2dddb0c9c7848f1ae59d9cf99c86bd`)
contains 388 entries. Traversing the exact versioned dependency graph from
oa-convert reaches 137 packages: the three unchanged local crates and 134
crates.io packages. The projection's canonical SHA-256 is
`d866b7a52665e8b55fc0a5160ff11fdba6548188a04bb6ec4ebd938003f28805`.
All registry archives are fetched from the fixed static crates.io host with
the exact original checksum; redirects and ambient proxies are refused.
There is no fetch of arbitrary Git sources, alternate providers, upstream
tests or corpora. The extraction refuses links, non-regular members,
noncanonical paths, collisions, checksum changes and excess bytes/files.
Crate fetch/expanded data are capped (64 MiB/128 MiB per crate,
512 MiB/2 GiB aggregate, and bounded member counts).

The external temporary workspace contains copies of the original three
crates without edits, plus a minimal three-member Cargo workspace and a
directory source built from those checked archive bytes. The runner installs
the fixed official Rust 1.100.1 toolchain, then performs Cargo resolution,
metadata and locked release build on Ubuntu 24.04 only under the existing
unprivileged bubblewrap executable with distinct network, mount and PID
namespaces, no-new-privs, dropped capabilities, no nested user namespaces
and a scrubbed environment. The job and host helper both require the exact
named proof branch, even for manual dispatch. A bubblewrap namespace
preflight runs before toolchain/crate downloads; missing executable,
unavailable namespace support or failed isolation aborts the gate without
installing another sandbox or falling back to same-UID host execution.

The isolated root mounts only read-only required system executables,
libraries and headers, the exact Rust toolchain and Python distribution,
verified source/dependency directories and two selected proof files. The
new /proc belongs to the isolated PID namespace, /dev is viewer-created,
and /tmp is a bounded tmpfs. Only separate proof lock workspace, Cargo and target
directories are writable host mounts; the workspace crate inputs and config
are nested read-only mounts; the host checkout, runner home,
runner temp root, credentials and environment are not mounted. This is
a stronger isolation boundary, not evidence of protection against every
kernel or toolchain vulnerability. The raw Cargo, converter and bubblewrap
child output never reaches the workflow command parser; bounded capture
and escaped controlled JSON summaries are used.
The isolated Cargo home has no alternate registry. Offline resolution is
allowed to omit unused workspace-unified optional packages/edges only;
every resolved identity/version/source/checksum and dependency edge must
belong to the exact pinned graph, and local crate dependencies must match
exactly. The final lock must not change during build. The gate prints a
reviewable package manifest of exact resolved versions, checksums,
dependency edges and declared licenses; this is **not a transitive licensing
clearance or reproducible-binary claim**.

Build phases have a time limit, two build jobs, per-file write and metadata
caps, and observed aggregate temporary disk monitoring. This is not a full
malicious-build sandbox or a hard disk quota; the dedicated ephemeral hosted
runner does not expose host credentials or private files in the isolated
build root and has no network during
resolution/build/fixture invocation. The fixture uses a bounded subprocess,
measures the actual binary SHA-256 and compares the unchanged converter's
real JSON to the independent existing DOCX paragraph contract. No executable
is uploaded or distributed.

The unchanged upstream converter trims paragraph whitespace and numbers
only nonempty paragraphs. Accordingly, the positive synthetic DOCX contains
two plain nonblank paragraphs, while two separate negative controls use
blank paragraph ordinal gaps and leading whitespace. Their actual converter
loss must be observed and then rejected by the independent exact contract;
the adapter must never invent original ordinals or reconstruct trimmed
text. This is a narrow black-box proof of exact supported inputs and truthful
refusal of known unsupported input, not general DOCX ingestion support.

At authoring time no Rust toolchain, registry archive, build, binary or
hosted result has been exercised locally. Only the static pinned inventory
and offline Python orchestration tests have run. The actual hosted gate
must pass before even the narrow black-box claim is made.

The host independently reopens only the dedicated lock and converter output
using descriptor-relative no-follow traversal from the absolute root.
Every ancestor must be an ordinary owned directory; within the proof area,
directories must not be group/world-writable. The final file must be a
bounded, regular, owner-owned single-link object, with matching descriptor,
path entry, and ancestor identities before and after reading. Symlinked
ancestors, hardlinks and observed path/file replacement are rejected. The
host verifies the reported graph/lock, actual output binary hash, deterministic
synthetic receipt and exact licensing disclaimer rather than accepting an
arbitrary child assertion. This does not execute the binary on the host.
