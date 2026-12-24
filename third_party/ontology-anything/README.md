# Ontology Anything — pinned production source subset

This directory contains **unmodified upstream source**, not a built or running
JARVIS feature. Upstream:
[Minhyeong Yu, Ontology Anything: Turn any data into a verified ontology](https://github.com/gogoymh/ontology-anything)
(version 0.1.0), commit
[`23f64a2c986e772e331168e204ef5b048a91cb8d`](https://github.com/gogoymh/ontology-anything/tree/23f64a2c986e772e331168e204ef5b048a91cb8d).
The exact upstream software citation is preserved at
[`upstream/CITATION.cff`](upstream/CITATION.cff).

## Reused as-is and credited

- `upstream/crates/oa-convert/src/`: all 43 production Rust source files,
  the original manifest and upstream converter README.
- `upstream/crates/oa-charset/src/`: all three production Rust source files
  and the original manifest.
- `upstream/crates/oa-names/src/lib.rs`: original production Rust library and
  manifest.
- Original root `LICENSE`, `CITATION.cff`, and `Cargo.lock` (the latter
  is upstream provenance only, not a lock for a JARVIS build).

These are the 54 selected upstream files, exactly 1,349,314 bytes, fetched from
the pinned GitHub Contents API and individually verified against the original
Git blob SHA-1 and declared size. The three source-directory Git tree hashes
were independently reconstructed from their exact direct file rosters and
matched the upstream directory tree identifiers. There are no edited,
reformatted, generated replacement, or reconstructed upstream files in this
subset. `UPSTREAM-GIT-INVENTORY.json` records each original path/size/blob ID,
and `SHA256SUMS` additionally pins the exact bytes of all 55 vendored source,
metadata and license files (1,350,767 bytes including the Adobe license).

Upstream is released under the Apache License, Version 2.0, reproduced
verbatim in [`upstream/LICENSE`](upstream/LICENSE). Existing copyright notices,
manifest licensing fields and attribution are retained.

The original `oa-convert/src/cid_tables.rs` includes generated Adobe CMap
mapping data and a separate copyright header, Copyright 1990–2023 Adobe.
The full BSD 3-Clause license from
[Adobe CMap Resources](https://github.com/adobe-type-tools/cmap-resources/blob/master/LICENSE.md)
is included unchanged at
[`licenses/Adobe-CMap-LICENSE.md`](licenses/Adobe-CMap-LICENSE.md), pinned
by original Git blob `2552cc990c12f85cdc50ef3c5185061a8c64e326` (1,453 bytes).
Do not interpret this as Apache relicensing of the Adobe-generated data or
Adobe endorsement.

## Scope and remaining gates

Only the specified production source was copied. No full repository clone,
submodule, upstream tests, gold PDFs, datasets, model/checkpoint files, native
executables, dependency source, or runtime media was fetched or included. The
upstream root workspace manifest is intentionally absent. The original
`Cargo.lock` describes its upstream workspace and is retained for provenance;
it is not a solved dependency graph or an authorization to install dependencies
for JARVIS.

No Rust build, upstream suite, binary execution, model call, actual document
processing, performance measurement, license-complete dependency packaging,
or integration result has been claimed. Before enabling any adapter, create a
separate workspace outside these unchanged sources, audit and pin the actual
resolved dependency graph/licenses, build offline from approved inputs, and
verify resource/format/path bounds plus source-provenance behavior on authorized
local synthetic fixtures. The eventual JARVIS ingestion adapter must restrict
which formats and owner-selected local documents it accepts; the broad
capabilities in the upstream source and README do not imply permission to
read email, chat exports, archives, databases, network resources, media or
private files.

To verify the exact checked-in source/license inventory locally without Rust,
dependencies or network:

```sh
python third_party/ontology-anything/verify_vendor.py
```
