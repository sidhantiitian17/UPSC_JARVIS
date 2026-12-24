"""Offline byte-for-byte verification of the intentionally narrow upstream subset."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path, PurePosixPath

BASE = Path(__file__).resolve().parent
COMMIT = "23f64a2c986e772e331168e204ef5b048a91cb8d"
ADOBE = "2552cc990c12f85cdc50ef3c5185061a8c64e326"
TREES = {
    "oa-convert": (43, 1175133, "075adc74d0b105959e3825e87941c3074ddf8f09"),
    "oa-charset": (3, 50273, "046033ecc10038f276c7c4c93fbf2d4879fffaee"),
    "oa-names": (1, 4193, "b34491f669a78d21b4dde2ee0d0dded62a1c75e8"),
}
META = {
    "LICENSE": (11358, "d645695673349e3947e8e5ae42332d0ac3164cd7"),
    "CITATION.cff": (850, "384c0ad63a90082bf795db0a7cf132662a1f8ade"),
    "Cargo.lock": (95721, "b7ee68982de13735c4bc4a12ab57f6df9a840bfb"),
    "crates/oa-convert/Cargo.toml": (1734, "47fe1d1f401921a76c4c8d11dec0c235a30271c0"),
    "crates/oa-convert/README.md": (9132, "084bcd6c4a918017ea57034351704af43560ea72"),
    "crates/oa-charset/Cargo.toml": (546, "d755498f9669f079a8527e64eae7843289878d48"),
    "crates/oa-names/Cargo.toml": (374, "82f6bfe1573c0b5030780b6037574fe7c1138f42"),
}


def git_object(kind: str, data: bytes) -> str:
    return hashlib.sha1(f"{kind} {len(data)}\0".encode() + data).hexdigest()


def require(condition: bool, message: str) -> None:
    if not condition:
        raise SystemExit(f"Vendor verification failed: {message}")


def main() -> None:
    record = json.loads(
        (BASE / "UPSTREAM-GIT-INVENTORY.json").read_text(encoding="utf-8")
    )
    require(
        record["repo"] == "gogoymh/ontology-anything" and record["commit"] == COMMIT,
        "upstream identity",
    )
    rows = record["files"]
    require(
        len(rows) == 54 and sum(row["size"] for row in rows) == 1349314,
        "upstream file count or total size",
    )
    names = set()
    actual = {}
    for row in rows:
        name = row["path"]
        path = PurePosixPath(name)
        require(
            not path.is_absolute()
            and path.as_posix() == name
            and ".." not in path.parts
            and row["type"] == "file"
            and name not in names,
            "unrecognized upstream path",
        )
        names.add(name)
        file = BASE / "upstream" / name
        require(file.is_file() and not file.is_symlink(), f"missing/linked file {name}")
        data = file.read_bytes()
        require(
            len(data) == row["size"] and git_object("blob", data) == row["sha"],
            f"Git blob {name}",
        )
        actual[f"upstream/{name}"] = hashlib.sha256(data).hexdigest()

    source_names = set()
    for crate, (count, size, sha) in TREES.items():
        prefix = f"crates/{crate}/src/"
        entries = sorted(
            (row for row in rows if row["path"].startswith(prefix)),
            key=lambda row: row["path"],
        )
        require(
            len(entries) == count
            and sum(row["size"] for row in entries) == size
            and all(
                "/" not in row["path"].removeprefix(prefix)
                and row["path"].endswith(".rs")
                for row in entries
            ),
            f"source tree roster {crate}",
        )
        source_names.update(row["path"] for row in entries)
        body = b"".join(
            b"100644 "
            + row["path"].removeprefix(prefix).encode()
            + b"\0"
            + bytes.fromhex(row["sha"])
            for row in entries
        )
        require(
            git_object("tree", body) == sha and record["trees"][crate] == sha,
            f"Git tree {crate}",
        )
    require(names == source_names | set(META), "additional or missing upstream file")
    for row in rows:
        if row["path"] in META:
            require(
                (row["size"], row["sha"]) == META[row["path"]],
                f"pinned metadata {row['path']}",
            )
    installed = {
        p.relative_to(BASE / "upstream").as_posix()
        for p in (BASE / "upstream").rglob("*")
        if p.is_file()
    }
    require(installed == names, "on-disk upstream inventory mismatch")
    adobe = BASE / "licenses/Adobe-CMap-LICENSE.md"
    require(adobe.is_file() and not adobe.is_symlink(), "Adobe notice missing/linked")
    data = adobe.read_bytes()
    require(
        len(data) == 1453 and git_object("blob", data) == ADOBE,
        "Adobe license Git blob",
    )
    actual["licenses/Adobe-CMap-LICENSE.md"] = hashlib.sha256(data).hexdigest()
    sums = "".join(f"{actual[name]}  {name}\n" for name in sorted(actual))
    require(
        (BASE / "SHA256SUMS").read_text(encoding="utf-8") == sums,
        "SHA256 inventory mismatch",
    )
    print(
        "Verified 54 exact upstream files, three exact source trees and the exact Adobe BSD license (55 files)."
    )


if __name__ == "__main__":
    main()
