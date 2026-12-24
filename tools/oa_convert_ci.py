"""Separate, fail-closed hosted proof for the exact vendored oa-convert source."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import json
import os
import re
import selectors
import shutil
import signal
import stat
import subprocess
import sys
import tarfile
import tempfile
import time
import tomllib
import urllib.parse
import urllib.request
import zipfile
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[1]
UPSTREAM = ROOT / "third_party/ontology-anything/upstream"
LOCK_SHA = "ed97e8fd9f2465579ef2ffd67819c33e6b2dddb0c9c7848f1ae59d9cf99c86bd"
GRAPH_SHA = "d866b7a52665e8b55fc0a5160ff11fdba6548188a04bb6ec4ebd938003f28805"
REGISTRY = "registry+https://github.com/rust-lang/crates.io-index"
LOCAL = {("oa-convert", "0.1.0"), ("oa-charset", "0.1.0"), ("oa-names", "0.1.0")}
START = ("oa-convert", "0.1.0")
TOOLCHAIN = "1.100.1"
LICENSING = "Declared metadata only; no transitive license clearance."
TARGET = "x86_64-unknown-linux-gnu"
MAX_CRATE = 64 << 20
MAX_TOTAL_CRATES = 512 << 20
MAX_EXPANDED = 128 << 20
MAX_TOTAL_EXPANDED = 2 << 30
MAX_FILES = 20_000
MAX_TOTAL_FILES = 100_000
MAX_OUTPUT = 512 << 10
MAX_METADATA = 64 << 20
MAX_BUILD_DISK = 12 << 30
SHA = re.compile(r"[a-f0-9]{64}\Z")
NAME = re.compile(r"[A-Za-z0-9_-]{1,100}\Z")
VERSION = re.compile(r"[A-Za-z0-9.+-]{1,100}\Z")


class ProofError(RuntimeError):
    pass


def require(condition, message):
    if not condition:
        raise ProofError(message)


def canonical(value):
    return json.dumps(
        value, ensure_ascii=True, sort_keys=True, separators=(",", ":")
    ).encode()


def sha(value: bytes):
    return hashlib.sha256(value).hexdigest()


@dataclass(frozen=True)
class Package:
    name: str
    version: str
    source: str | None
    checksum: str | None
    edges: tuple[tuple[str, str], ...]

    @property
    def key(self):
        return (self.name, self.version)

    def row(self):
        return [
            self.name,
            self.version,
            self.source,
            self.checksum,
            [list(x) for x in self.edges],
        ]


def graph(raw: bytes):
    lock = tomllib.loads(raw.decode("utf-8"))
    require(lock.get("version") == 4, "Unsupported Cargo.lock format")
    packages = lock.get("package")
    require(
        isinstance(packages, list) and 0 < len(packages) <= 1000, "Invalid lock roster"
    )
    by_name = defaultdict(list)
    index = {}
    for p in packages:
        require(isinstance(p, dict), "Invalid lock package")
        name, version = p.get("name"), p.get("version")
        require(isinstance(name, str) and NAME.fullmatch(name), "Invalid package name")
        require(
            isinstance(version, str) and VERSION.fullmatch(version),
            "Invalid package version",
        )
        key = (name, version)
        require(key not in index, "Duplicate lock package identity")
        by_name[name].append(p)
        index[key] = p
    out = {}
    pending = [START]
    while pending:
        key = pending.pop()
        if key in out:
            continue
        require(key in index, "Lock dependency missing")
        p = index[key]
        source, checksum = p.get("source"), p.get("checksum")
        if key in LOCAL:
            require(
                source is None and checksum is None,
                "Local upstream crate must remain local",
            )
        else:
            require(
                source == REGISTRY
                and isinstance(checksum, str)
                and SHA.fullmatch(checksum),
                "Unpinned or non-crates.io dependency",
            )
        edges = []
        for dep in p.get("dependencies", []):
            require(isinstance(dep, str), "Invalid dependency reference")
            parts = dep.split(" ")
            require(len(parts) in (1, 2), "Ambiguous or foreign dependency source")
            matches = by_name.get(parts[0], [])
            if len(parts) == 2:
                matches = [q for q in matches if q["version"] == parts[1]]
            require(len(matches) == 1, "Ambiguous or absent dependency reference")
            child = (matches[0]["name"], matches[0]["version"])
            require(child not in edges, "Duplicate dependency edge")
            edges.append(child)
            pending.append(child)
        out[key] = Package(*key, source, checksum, tuple(sorted(edges)))
    return out, len(packages)


def upstream_graph():
    raw = (UPSTREAM / "Cargo.lock").read_bytes()
    require(sha(raw) == LOCK_SHA, "Upstream lock digest mismatch")
    result, total = graph(raw)
    require(
        total == 388
        and len(result) == 137
        and sum(p.source is not None for p in result.values()) == 134,
        "Unexpected upstream production closure",
    )
    require(
        sha(canonical([result[k].row() for k in sorted(result)])) == GRAPH_SHA,
        "Pinned upstream production graph digest mismatch",
    )
    require(
        {k for k, p in result.items() if p.source is None} == LOCAL,
        "Unexpected path crates",
    )
    return result


def verified_resolution(raw: bytes, pinned: dict):
    resolved, total = graph(raw)
    require(len(resolved) == total, "Resolved lock includes disconnected packages")
    require(LOCAL.issubset(resolved), "Missing local crates")
    for key, p in resolved.items():
        previous = pinned.get(key)
        require(
            previous is not None
            and p.source == previous.source
            and p.checksum == previous.checksum,
            "Resolved package identity/checksum changed",
        )
        require(
            set(p.edges).issubset(previous.edges), "Resolved dependency edge changed"
        )
        if key in LOCAL:
            require(p.edges == previous.edges, "Local crate dependency closure changed")
    return resolved


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ProofError("Registry redirect refused")


def download(package: Package, remaining: int):
    filename = urllib.parse.quote(f"{package.name}-{package.version}.crate", safe="")
    url = f"https://static.crates.io/crates/{urllib.parse.quote(package.name, safe='')}/{filename}"
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    with opener.open(
        urllib.request.Request(
            url,
            headers={
                "User-Agent": "JARVIS-pinned-CI-proof/1",
                "Accept-Encoding": "identity",
            },
        ),
        timeout=20,
    ) as reply:
        require(reply.status == 200 and reply.geturl() == url, "Registry fetch refused")
        require(
            reply.headers.get("Content-Encoding", "identity").lower() == "identity",
            "Unexpected registry content encoding",
        )
        limit = min(MAX_CRATE, remaining)
        require(limit > 0, "Compressed package budget exhausted")
        raw = reply.read(limit + 1)
    require(0 < len(raw) <= limit, "Compressed package bound exceeded")
    require(sha(raw) == package.checksum, "Crate checksum mismatch")
    return raw


class BoundedReader:
    def __init__(self, stream, limit):
        self.stream = stream
        self.limit = limit
        self.total = 0

    def read(self, n=-1):
        allowed = self.limit - self.total
        raw = self.stream.read(min(n, allowed + 1) if n >= 0 else allowed + 1)
        self.total += len(raw)
        require(self.total <= self.limit, "Expanded crate size bound exceeded")
        return raw


def safe_extract(
    package: Package, raw: bytes, vendor: Path, remaining: int, files_left: int
):
    require(
        package.source == REGISTRY and sha(raw) == package.checksum,
        "Unverified package",
    )
    prefix = f"{package.name}-{package.version}"
    destination = vendor / prefix
    destination.mkdir()
    checksums = {}
    seen = set()
    expanded = BoundedReader(
        gzip.GzipFile(fileobj=io.BytesIO(raw)), min(remaining, MAX_EXPANDED)
    )
    try:
        with tarfile.open(fileobj=expanded, mode="r|") as tar:
            for member in tar:
                name = member.name.rstrip("/") if member.isdir() else member.name
                p = PurePosixPath(name)
                require(
                    0 < len(name) <= 512
                    and not p.is_absolute()
                    and p.as_posix() == name
                    and p.parts
                    and p.parts[0] == prefix
                    and all(x not in (".", "..") for x in p.parts)
                    and "\\" not in name
                    and not any(ord(c) < 32 or ord(c) == 127 for c in name)
                    and name not in seen
                    and len(seen) < min(MAX_FILES, files_left),
                    "Invalid tar path or member bound",
                )
                require(
                    member.type in (tarfile.REGTYPE, tarfile.AREGTYPE, tarfile.DIRTYPE)
                    and not member.sparse,
                    "Special tar member refused",
                )
                seen.add(name)
                relative = PurePosixPath(*p.parts[1:]).as_posix()
                if relative == ".":
                    require(member.isdir(), "Archive package root must be a directory")
                    continue
                require(
                    relative != ".cargo-checksum.json", "Reserved checksum file refused"
                )
                output = destination.joinpath(*p.parts[1:])
                if member.isdir():
                    output.mkdir(parents=True, exist_ok=True)
                    continue
                require(0 <= member.size <= MAX_EXPANDED, "Invalid tar member size")
                output.parent.mkdir(parents=True, exist_ok=True)
                stream = tar.extractfile(member)
                require(stream is not None, "Missing tar file bytes")
                digest = hashlib.sha256()
                copied = 0
                with output.open("xb") as out:
                    while block := stream.read(1 << 20):
                        copied += len(block)
                        require(copied <= member.size, "Tar member size changed")
                        digest.update(block)
                        out.write(block)
                require(copied == member.size, "Truncated tar member")
                output.chmod(0o700 if member.mode & 0o100 else 0o600)
                checksums[relative] = digest.hexdigest()
        manifest = tomllib.loads((destination / "Cargo.toml").read_text("utf-8"))
        require(
            manifest.get("package", {}).get("name") == package.name
            and manifest.get("package", {}).get("version") == package.version,
            "Crate manifest identity changed",
        )
        (destination / ".cargo-checksum.json").write_bytes(
            canonical({"files": checksums, "package": package.checksum})
        )
        return expanded.total, len(seen)
    except BaseException:
        shutil.rmtree(destination)
        raise


def verify_vendored(vendor: Path, pinned: dict):
    inventory = {}
    names = {f"{p.name}-{p.version}": p for p in pinned.values() if p.source}
    require({p.name for p in vendor.iterdir()} == set(names), "Vendor roster changed")
    for name, package in names.items():
        path = vendor / name
        require(path.is_dir() and not path.is_symlink(), "Invalid package directory")
        checksum_bytes = (path / ".cargo-checksum.json").read_bytes()
        rec = json.loads(checksum_bytes.decode("utf-8"))
        inventory[name] = sha(checksum_bytes)
        require(
            rec.get("package") == package.checksum,
            "Vendor package checksum pin changed",
        )
        seen = {}
        for f in path.rglob("*"):
            require(not f.is_symlink(), "Linked vendor member")
            if f.is_file() and f.relative_to(path).as_posix() != ".cargo-checksum.json":
                seen[f.relative_to(path).as_posix()] = sha(f.read_bytes())
        require(seen == rec.get("files"), "Vendor source changed")
    return sha(canonical(inventory))


def prepare(workspace: Path):
    require(os.environ.get("GITHUB_ACTIONS") == "true", "Hosted CI only")
    require(
        workspace.is_dir()
        and not any(workspace.iterdir())
        and not workspace.is_symlink(),
        "Expected new empty isolated workspace",
    )
    subprocess.run(
        [sys.executable, str(UPSTREAM.parent / "verify_vendor.py")],
        check=True,
        timeout=30,
    )
    pinned = upstream_graph()
    shutil.copytree(UPSTREAM / "crates", workspace / "crates")
    (workspace / "Cargo.toml").write_text(
        '[workspace]\nresolver = "2"\nmembers = ["crates/oa-convert", "crates/oa-charset", "crates/oa-names"]\n',
        encoding="utf-8",
    )
    vendor = workspace / "vendor"
    vendor.mkdir()
    cargo = workspace / ".cargo"
    cargo.mkdir()
    (cargo / "config.toml").write_text(
        '[source.crates-io]\nreplace-with = "pinned"\n[source.pinned]\n'
        'directory = "vendor"\n[net]\noffline = true\n',
        encoding="utf-8",
    )
    remaining, expanded, files = MAX_TOTAL_CRATES, MAX_TOTAL_EXPANDED, MAX_TOTAL_FILES
    for key in sorted(pinned):
        package = pinned[key]
        if package.source is None:
            continue
        raw = download(package, remaining)
        remaining -= len(raw)
        size, count = safe_extract(package, raw, vendor, expanded, files)
        expanded -= size
        files -= count
    verify_vendored(vendor, pinned)
    print("Prepared 134 exact checksum-verified crates, no Cargo network resolution.")


def _json_pairs(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "Duplicate converter JSON field")
        result[key] = value
    return result


def adapt(raw: bytes) -> bytes:
    require(0 < len(raw) <= MAX_OUTPUT, "Converter output bound")
    document = json.loads(raw.decode("utf-8"), object_pairs_hook=_json_pairs)
    require(
        type(document) is dict
        and set(document) == {"format", "segments"}
        and document["format"] == "docx"
        and type(document["segments"]) is list
        and 0 < len(document["segments"]) <= 100,
        "Unexpected converter document or warning",
    )
    result = []
    for segment in document["segments"]:
        require(
            type(segment) is dict
            and set(segment) == {"role", "locator", "type", "text"}
            and segment["role"] == "body"
            and segment["type"] == "text"
            and type(segment["locator"]) is dict
            and set(segment["locator"]) == {"paragraph"}
            and type(segment["locator"]["paragraph"]) is int
            and segment["locator"]["paragraph"] > 0
            and type(segment["text"]) is str,
            "Unexpected converter segment or locator",
        )
        # Preserve upstream locator exactly. Never invent original ordinal gaps
        # or repair trimmed source text to make the independent contract pass.
        result.append(
            {"ordinal": segment["locator"]["paragraph"], "text": segment["text"]}
        )
    return canonical(result)


def fixture(paragraphs):
    from xml.sax.saxutils import escape

    w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    ct = "http://schemas.openxmlformats.org/package/2006/content-types"
    rels = "http://schemas.openxmlformats.org/package/2006/relationships"
    doc_type = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument"
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", compression=zipfile.ZIP_DEFLATED) as z:

        def put(name, text):
            member = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            member.compress_type = zipfile.ZIP_DEFLATED
            member.external_attr = (0o100600) << 16
            z.writestr(member, text)

        put(
            "[Content_Types].xml",
            f'<Types xmlns="{ct}">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
            "</Types>",
        )
        put(
            "_rels/.rels",
            f'<Relationships xmlns="{rels}"><Relationship Id="r1" Type="{doc_type}" Target="word/document.xml"/></Relationships>',
        )
        body = "".join(
            "<w:p>"
            + "".join(
                '<w:r><w:t xml:space="preserve">' + escape(run) + "</w:t></w:r>"
                for run in p
            )
            + "</w:p>"
            for p in paragraphs
        )
        put(
            "word/document.xml",
            f'<w:document xmlns:w="{w}"><w:body>{body}</w:body></w:document>',
        )
    return b.getvalue()


def run_converter(binary: Path, data: bytes) -> bytes:
    with tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as err:
        process = subprocess.Popen(
            [
                "/usr/bin/prlimit",
                f"--fsize={MAX_OUTPUT}:{MAX_OUTPUT}",
                "--",
                str(binary),
                "-",
                "--type",
                "docx",
                "--json",
            ],
            stdin=subprocess.PIPE,
            stdout=out,
            stderr=err,
            start_new_session=True,
        )
        try:
            process.communicate(data, timeout=15)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait(timeout=5)
            raise ProofError("Synthetic converter timed out") from None
        require(process.returncode == 0, "Synthetic converter exited unsuccessfully")
        out.seek(0)
        raw = out.read(MAX_OUTPUT + 1)
        return adapt(raw)


def synthetic_gate(binary: Path):
    sys.path.insert(0, str(ROOT / "apps/sidecar/src"))
    from jarvis.library.docx_contract import ContractError, convert_docx

    pin = sha(binary.read_bytes())
    reports = []
    cases = [(["Synthetic first ", "paragraph."], ["नमस्ते practice."])]
    for paragraphs in cases:
        data = fixture(paragraphs)
        result = convert_docx(
            data,
            owner_authorized=True,
            expected_source_sha256=sha(data),
            converter_sha256=pin,
            runner=lambda raw: run_converter(binary, raw),
        )
        require(
            result["segments"]
            == [
                {"ordinal": 1, "text": "Synthetic first paragraph."},
                {"ordinal": 2, "text": "नमस्ते practice."},
            ],
            "Exact synthetic proof mismatch",
        )
        reports.append(
            {
                "binary_sha256": pin,
                "source_sha256": result["source_sha256"],
                "segment_sha256": result["segment_sha256"],
                "positive": "verified synthetic paragraphs",
            }
        )
    # Known scope boundary: upstream trims and counts non-empty blocks, so an
    # exact original-ordinal contract must refuse these rather than invent values.
    negative_cases = [
        (
            (["First."], [], ["Third."]),
            [{"ordinal": 1, "text": "First."}, {"ordinal": 2, "text": "Third."}],
        ),
        (([" Leading space."],), [{"ordinal": 1, "text": "Leading space."}]),
    ]
    for paragraphs, loss in negative_cases:
        data = fixture(paragraphs)
        observed = run_converter(binary, data)
        require(
            json.loads(observed) == loss,
            "Known upstream loss control changed; review adapter contract",
        )
        try:
            convert_docx(
                data,
                owner_authorized=True,
                expected_source_sha256=sha(data),
                converter_sha256=pin,
                runner=lambda raw, observed=observed: observed,
            )
        except ContractError:
            reports.append({"negative": "exact original-text/ordinal control refused"})
        else:
            raise ProofError("Known unsupported loss was silently accepted")
    return reports


def sandboxed():
    require(
        os.environ.get("JARVIS_OA_HOSTED") == "1" and os.geteuid() != 0,
        "Expected unprivileged hosted proof",
    )
    for namespace in ("net", "pid", "mnt"):
        outside = os.environ.get("JARVIS_OUTSIDE_" + namespace.upper() + "NS", "")
        require(
            re.fullmatch(namespace + r":\[\d+\]", outside)
            and os.readlink("/proc/self/ns/" + namespace) != outside,
            "Required isolated namespace missing",
        )
    require(
        not any(key.startswith(("GITHUB_", "ACTIONS_")) for key in os.environ),
        "Runner environment reached isolated proof",
    )
    require(
        re.search(
            r"^NoNewPrivs:\s+1$", Path("/proc/self/status").read_text(), re.MULTILINE
        ),
        "No-new-privs missing",
    )


def build(workspace: Path):
    sandboxed()
    pinned = upstream_graph()
    vendor_digest = verify_vendored(workspace / "vendor", pinned)
    cargo = ["/opt/rust/bin/cargo"]
    version_logs = bounded_command(
        ["/opt/rust/bin/rustc", "--version"], timeout=10, stdout_limit=4096
    )
    require(
        version_logs.startswith(("rustc " + TOOLCHAIN + " ").encode()),
        "Wrong isolated Rust toolchain",
    )

    # The hosted proof has strict source-archive bounds, finite build time,
    # per-file write limits and an observed aggregate temporary disk ceiling.
    # This is not an arbitrary-code filesystem sandbox or a hard project quota.
    def disk_used():
        total = 0
        for root in (
            workspace,
            Path(os.environ["CARGO_HOME"]),
            Path(os.environ["CARGO_TARGET_DIR"]),
        ):
            for directory, _, files in os.walk(root, followlinks=False):
                for name in files:
                    try:
                        total += os.lstat(Path(directory) / name).st_size
                    except FileNotFoundError:
                        pass
                    if total > MAX_BUILD_DISK:
                        return total
        return total

    def run(args, capture=False):
        return bounded_command(
            ["/usr/bin/prlimit", "--fsize=1073741824:1073741824", "--", *cargo, *args],
            cwd=workspace,
            timeout=900,
            stdout_limit=MAX_METADATA if capture else 16 << 20,
            stderr_limit=16 << 20,
            check=lambda: require(
                disk_used() <= MAX_BUILD_DISK,
                "Observed temporary build disk ceiling exceeded",
            ),
        )

    # Only the checksum-verified directory source exists; no fallback index/network.
    run(["generate-lockfile", "--offline"])
    lock = (workspace / "Cargo.lock").read_bytes()
    resolved = verified_resolution(lock, pinned)
    metadata = json.loads(
        run(
            ["metadata", "--offline", "--locked", "--format-version", "1"], capture=True
        )
    )
    observed = {}
    for pkg in metadata["packages"]:
        key = pkg["name"], pkg["version"]
        require(
            key in resolved and pkg.get("source") == resolved[key].source,
            "Unexpected cargo metadata identity",
        )
        require(key not in observed, "Duplicate Cargo metadata identity")
        observed[key] = {
            "name": key[0],
            "version": key[1],
            "source": resolved[key].source,
            "checksum": resolved[key].checksum,
            "declared_license": pkg.get("license"),
            "license_file_declared": bool(pkg.get("license_file")),
            "dependencies": [list(e) for e in resolved[key].edges],
        }
    require(set(observed) == set(resolved), "Cargo metadata and lock mismatch")
    manifest = {
        "toolchain": TOOLCHAIN,
        "target": TARGET,
        "upstream_lock_sha256": LOCK_SHA,
        "upstream_closure_sha256": GRAPH_SHA,
        "resolved_lock_sha256": sha(lock),
        "packages": [observed[k] for k in sorted(observed)],
        "licensing": LICENSING,
    }
    run(
        [
            "build",
            "--offline",
            "--locked",
            "--release",
            "--target",
            TARGET,
            "--jobs",
            "2",
            "-p",
            "oa-convert",
            "--bin",
            "oa-convert",
        ]
    )
    require(
        (workspace / "Cargo.lock").read_bytes() == lock, "Lock changed during build"
    )
    require(
        verify_vendored(workspace / "vendor", pinned) == vendor_digest,
        "Vendor checksum inventory changed",
    )
    for src in (UPSTREAM / "crates").rglob("*"):
        if src.is_file():
            require(
                (
                    workspace / "crates" / src.relative_to(UPSTREAM / "crates")
                ).read_bytes()
                == src.read_bytes(),
                "Unmodified upstream source changed in proof workspace",
            )
    # Cargo target dir is fixed explicitly by the isolated workflow env.
    binary = Path(os.environ["CARGO_TARGET_DIR"]) / TARGET / "release" / "oa-convert"
    require(
        binary.is_file() and not binary.is_symlink(), "Expected built converter binary"
    )
    print(
        json.dumps(
            {
                "status": "passed",
                "manifest": manifest,
                "synthetic": synthetic_gate(binary),
            },
            ensure_ascii=True,
        )
    )


def bounded_command(
    command, *, timeout, stdout_limit, stderr_limit=1 << 20, cwd=None, check=None
):
    """Never stream untrusted command output to the workflow log."""
    process = subprocess.Popen(
        command,
        cwd=cwd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        stdin=subprocess.DEVNULL,
        start_new_session=True,
    )
    buffers = {"stdout": bytearray(), "stderr": bytearray()}
    limits = {"stdout": stdout_limit, "stderr": stderr_limit}
    deadline = time.monotonic() + timeout
    next_check = 0.0
    completed = False
    try:
        with selectors.DefaultSelector() as sel:
            for name in buffers:
                stream = getattr(process, name)
                sel.register(stream, selectors.EVENT_READ, name)
            while sel.get_map():
                now = time.monotonic()
                require(now < deadline, "Isolated command timed out")
                if check is not None and now >= next_check:
                    check()
                    next_check = now + 1
                for key, _ in sel.select(0.2):
                    block = os.read(key.fileobj.fileno(), 65536)
                    name = key.data
                    if not block:
                        sel.unregister(key.fileobj)
                        continue
                    require(
                        len(buffers[name]) + len(block) <= limits[name],
                        "Isolated command output bound exceeded",
                    )
                    buffers[name].extend(block)
        process.wait(timeout=max(0.1, deadline - time.monotonic()))
        require(
            process.returncode == 0,
            "Isolated command failed (exit "
            + str(process.returncode)
            + ", stdout bytes "
            + str(len(buffers["stdout"]))
            + ", stderr bytes "
            + str(len(buffers["stderr"]))
            + ")",
        )
        if check is not None:
            check()
        completed = True
        return bytes(buffers["stdout"])
    finally:
        if not completed:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            process.wait(timeout=5)
        if process.stdout:
            process.stdout.close()
        if process.stderr:
            process.stderr.close()


PROOF_REF = "refs/heads/dot/ontology-converter-proof-20261224"


def host_guard(env):
    require(
        env.get("GITHUB_ACTIONS") == "true" and env.get("GITHUB_REF") == PROOF_REF,
        "Hosted proof is restricted to the dedicated reviewed branch",
    )


def sandbox_base():
    argv = [
        "/usr/bin/bwrap",
        "--unshare-all",
        "--unshare-user",
        "--disable-userns",
        "--die-with-parent",
        "--new-session",
        "--uid",
        str(os.getuid()),
        "--gid",
        str(os.getgid()),
        "--cap-drop",
        "ALL",
        "--clearenv",
        "--proc",
        "/proc",
        "--dev",
        "/dev",
        "--size",
        str(1 << 30),
        "--tmpfs",
        "/tmp",
        "--dir",
        "/home",
        "--dir",
        "/home/proof",
        "--ro-bind",
        "/usr/bin",
        "/usr/bin",
        "--ro-bind",
        "/usr/lib",
        "/usr/lib",
        "--ro-bind",
        "/usr/include",
        "/usr/include",
        "--symlink",
        "/usr/bin",
        "/bin",
        "--symlink",
        "/usr/lib",
        "/lib",
    ]
    for path in ("/usr/lib64", "/usr/libexec"):
        if Path(path).is_dir():
            argv.extend(["--ro-bind", path, path])
    if Path("/usr/lib64").is_dir():
        argv.extend(["--symlink", "/usr/lib64", "/lib64"])
    return argv


def sandbox_command(
    proof_dir: Path, toolchain: Path, python_root: Path, python_relative: Path
):
    """No broad checkout, host home, runner temp, credentials or host proc bind."""
    workspace = proof_dir / "workspace"
    require(
        not python_relative.is_absolute() and ".." not in python_relative.parts,
        "Invalid pinned Python relative executable",
    )
    argv = sandbox_base()
    # A new empty writable directory holds only the resolved lock; its actual
    # crate inputs/config are mounted read-only below it.
    argv.extend(["--bind", str(proof_dir / "build"), "/workspace"])
    readonly = [
        (toolchain, "/opt/rust"),
        (python_root, "/opt/proof-python"),
        (workspace / "crates", "/workspace/crates"),
        (workspace / "vendor", "/workspace/vendor"),
        (workspace / "Cargo.toml", "/workspace/Cargo.toml"),
        (workspace / ".cargo", "/workspace/.cargo"),
        (UPSTREAM, "/proof/third_party/ontology-anything/upstream"),
        (ROOT / "tools/oa_convert_ci.py", "/proof/tools/oa_convert_ci.py"),
        (
            ROOT / "apps/sidecar/src/jarvis/library/docx_contract.py",
            "/proof/apps/sidecar/src/jarvis/library/docx_contract.py",
        ),
    ]
    for source, dest in readonly:
        argv.extend(["--ro-bind", str(source), dest])
    for name in ("cargo", "target"):
        argv.extend(["--bind", str(proof_dir / name), "/" + name])
    env = {
        "PATH": "/opt/rust/bin:/opt/proof-python/bin:/usr/bin:/bin",
        "HOME": "/home/proof",
        "CARGO_HOME": "/cargo",
        "CARGO_TARGET_DIR": "/target",
        "CARGO_NET_OFFLINE": "true",
        "RUSTC": "/opt/rust/bin/rustc",
        "PYTHONHOME": "/opt/proof-python",
        "PYTHONUTF8": "1",
        "LD_LIBRARY_PATH": "/opt/proof-python/lib",
        "LANG": "C.UTF-8",
        "JARVIS_OA_HOSTED": "1",
    }
    for namespace in ("net", "pid", "mnt"):
        env["JARVIS_OUTSIDE_" + namespace.upper() + "NS"] = os.readlink(
            "/proc/self/ns/" + namespace
        )
    for key, value in env.items():
        argv.extend(["--setenv", key, value])
    argv.extend(
        [
            "--chdir",
            "/workspace",
            "/usr/bin/setpriv",
            "--no-new-privs",
            "/opt/proof-python/" + python_relative.as_posix(),
            "/proof/tools/oa_convert_ci.py",
            "build",
            "/workspace",
        ]
    )
    return argv


def safe_log(value):
    # Escape both GitHub workflow command marker forms; never emit raw child text.
    return (
        json.dumps(value, ensure_ascii=True, sort_keys=True)
        .replace("::", r"\u003a\u003a")
        .replace("##[", r"\u0023\u0023\u005b")
    )


def checked_proof_dir(path: Path, env):
    raw_base = env.get("RUNNER_TEMP", "")
    require(
        bool(raw_base) and Path(raw_base).is_absolute(), "Missing runner temporary root"
    )
    base = Path(raw_base).resolve(strict=True)
    require(
        path.is_absolute()
        and not path.is_symlink()
        and path.resolve(strict=True) == path
        and path.parent == base
        and re.fullmatch(r"oa-convert-proof-[A-Za-z0-9]{8}", path.name),
        "Expected dedicated runner proof directory",
    )
    for name in ("workspace", "build", "cargo", "target"):
        d = path / name
        require(
            d.is_dir() and not d.is_symlink() and d.stat().st_uid == os.getuid(),
            "Expected dedicated proof subdirectory",
        )
    return path


def preflight():
    host_guard(os.environ)
    require(
        shutil.which("bwrap") == "/usr/bin/bwrap" and os.geteuid() != 0,
        "Required unprivileged bubblewrap isolation unavailable; no fallback",
    )
    bounded_command(
        sandbox_base() + ["/usr/bin/setpriv", "--no-new-privs", "/usr/bin/true"],
        timeout=15,
        stdout_limit=4096,
        stderr_limit=4096,
    )
    print("Required bubblewrap namespace preflight passed.")


def _host_artifact_open(path: Path, proof_dir: Path):
    """Linux descriptor-relative traversal from the absolute root; no symlink follow."""
    require(
        path.is_absolute()
        and proof_dir.is_absolute()
        and path.is_relative_to(proof_dir)
        and all(part not in (".", "..") for part in path.parts),
        "Invalid proof artifact path",
    )
    uid = os.getuid()
    directory_flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
    directory = os.open("/", directory_flags)
    fd = None
    chain = []
    prefix = Path("/")
    try:
        for component in path.parts[1:-1]:
            child = os.open(component, directory_flags, dir_fd=directory)
            os.close(directory)
            directory = child
            prefix /= component
            info = os.fstat(directory)
            inside = prefix.is_relative_to(proof_dir)
            require(
                stat.S_ISDIR(info.st_mode)
                and (info.st_uid == uid if inside else info.st_uid in {0, uid})
                and (not inside or not info.st_mode & (stat.S_IWGRP | stat.S_IWOTH)),
                "Unexpected artifact directory owner or mode",
            )
            chain.append((info.st_dev, info.st_ino))
        fd = os.open(
            path.name,
            os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC,
            dir_fd=directory,
        )
        info = os.fstat(fd)
        entry = os.stat(path.name, dir_fd=directory, follow_symlinks=False)
        require(
            stat.S_ISREG(info.st_mode)
            and info.st_uid == uid
            and info.st_nlink == 1
            and _file_identity(info) == _file_identity(entry),
            "Expected ordinary single-link proof artifact",
        )
        result = (fd, tuple(chain), _file_identity(info))
        fd = None
        return result
    finally:
        if fd is not None:
            os.close(fd)
        os.close(directory)


def _file_identity(info):
    return (
        info.st_dev,
        info.st_ino,
        info.st_mode,
        info.st_uid,
        info.st_nlink,
        info.st_size,
        info.st_mtime_ns,
        info.st_ctime_ns,
    )


def host_artifact(path: Path, proof_dir: Path, limit: int, *, capture: bool = False):
    """Read bounded bytes and check descriptor plus full ancestor identity before/after."""
    fd = None
    try:
        fd, chain, identity = _host_artifact_open(path, proof_dir)
        size = identity[5]
        require(0 < size <= limit, "Isolated artifact size bound exceeded")
        digest = hashlib.sha256()
        saved = bytearray()
        total = 0
        while block := os.read(fd, min(1 << 20, limit + 1 - total)):
            total += len(block)
            require(total <= limit, "Isolated artifact grew during read")
            digest.update(block)
            if capture:
                saved.extend(block)
        require(
            total == size and _file_identity(os.fstat(fd)) == identity,
            "Isolated artifact changed during read",
        )
        repeated, after_chain, after_identity = _host_artifact_open(path, proof_dir)
        try:
            require(
                after_chain == chain and after_identity == identity,
                "Isolated artifact path changed",
            )
        finally:
            os.close(repeated)
        return digest.hexdigest(), bytes(saved) if capture else None
    except OSError:
        raise ProofError("Isolated artifact path unavailable or unsafe") from None
    finally:
        if fd is not None:
            os.close(fd)


def validate_report(report, proof_dir: Path):
    require(
        type(report) is dict
        and set(report) == {"status", "manifest", "synthetic"}
        and report["status"] == "passed",
        "Invalid isolated proof report",
    )
    manifest = report["manifest"]
    require(
        type(manifest) is dict
        and set(manifest)
        == {
            "toolchain",
            "target",
            "upstream_lock_sha256",
            "upstream_closure_sha256",
            "resolved_lock_sha256",
            "packages",
            "licensing",
        }
        and manifest["toolchain"] == TOOLCHAIN
        and manifest["target"] == TARGET
        and manifest["upstream_lock_sha256"] == LOCK_SHA
        and manifest["upstream_closure_sha256"] == GRAPH_SHA
        and manifest["licensing"] == LICENSING,
        "Invalid isolated manifest identity",
    )
    lock = proof_dir / "build" / "Cargo.lock"
    lock_sha, raw = host_artifact(lock, proof_dir, 1 << 20, capture=True)
    require(
        raw is not None and lock_sha == manifest["resolved_lock_sha256"],
        "Reported lock digest mismatch",
    )
    resolved = verified_resolution(raw, upstream_graph())
    observed = {}
    packages = manifest["packages"]
    require(
        isinstance(packages, list) and len(packages) == len(resolved),
        "Invalid isolated package roster",
    )
    for package in packages:
        require(
            type(package) is dict
            and set(package)
            == {
                "name",
                "version",
                "source",
                "checksum",
                "declared_license",
                "license_file_declared",
                "dependencies",
            },
            "Invalid package summary",
        )
        key = (package["name"], package["version"])
        expected = resolved.get(key)
        require(
            expected is not None
            and key not in observed
            and package["source"] == expected.source
            and package["checksum"] == expected.checksum
            and package["dependencies"] == [list(x) for x in expected.edges]
            and (
                package["declared_license"] is None
                or isinstance(package["declared_license"], str)
                and len(package["declared_license"]) <= 2048
            )
            and type(package["license_file_declared"]) is bool,
            "Reported package differs from resolved lock",
        )
        observed[key] = True
    require(set(observed) == set(resolved), "Missing reported package")
    binary = proof_dir / "target" / TARGET / "release" / "oa-convert"
    measured, _ = host_artifact(binary, proof_dir, 256 << 20)
    data = fixture((["Synthetic first ", "paragraph."], ["नमस्ते practice."]))
    segments = [
        {"ordinal": 1, "text": "Synthetic first paragraph."},
        {"ordinal": 2, "text": "नमस्ते practice."},
    ]
    expected_segment_digest = sha(
        json.dumps(
            segments, ensure_ascii=False, separators=(",", ":"), sort_keys=True
        ).encode("utf-8")
    )
    require(
        report["synthetic"]
        == [
            {
                "binary_sha256": measured,
                "source_sha256": sha(data),
                "segment_sha256": expected_segment_digest,
                "positive": "verified synthetic paragraphs",
            },
            {"negative": "exact original-text/ordinal control refused"},
            {"negative": "exact original-text/ordinal control refused"},
        ],
        "Isolated fixture summary mismatch",
    )
    return manifest, report["synthetic"]


def hosted(proof_dir: Path):
    host_guard(os.environ)
    proof_dir = checked_proof_dir(proof_dir, os.environ)
    require(
        not any((proof_dir / "build").iterdir()), "Expected new empty build directory"
    )
    require(
        shutil.which("bwrap") == "/usr/bin/bwrap" and os.geteuid() != 0,
        "Required unprivileged bubblewrap isolation unavailable; no fallback",
    )
    rustc = Path(
        bounded_command(
            ["rustup", "which", "--toolchain", TOOLCHAIN, "rustc"],
            timeout=10,
            stdout_limit=4096,
        )
        .decode()
        .strip()
    ).resolve()
    toolchain = rustc.parent.parent
    require(
        toolchain.name == TOOLCHAIN + "-" + TARGET
        and toolchain.is_relative_to(Path.home() / ".rustup/toolchains"),
        "Unexpected toolchain location",
    )
    python_root = Path(sys.base_prefix).resolve()
    require(
        python_root.is_relative_to(Path("/opt/hostedtoolcache/Python"))
        and sys.version_info[:2] == (3, 12),
        "Unexpected hosted Python location",
    )
    python = Path(sys.executable).resolve().relative_to(python_root)
    raw = bounded_command(
        sandbox_command(proof_dir, toolchain, python_root, python),
        timeout=3000,
        stdout_limit=256 << 10,
        stderr_limit=64 << 10,
    )
    report = json.loads(raw.decode("utf-8"), object_pairs_hook=_json_pairs)
    manifest, synthetic = validate_report(report, proof_dir)
    packages = manifest["packages"]
    print(
        "Isolated proof manifest: "
        + safe_log({k: v for k, v in manifest.items() if k != "packages"})
    )
    for package in packages:
        print("Package: " + safe_log(package))
    print("Synthetic controls: " + safe_log(synthetic))
    print("Hosted proof passed; no artifact published.")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "mode", choices=["plan", "prepare", "build", "hosted", "preflight"]
    )
    parser.add_argument("workspace", type=Path, nargs="?")
    args = parser.parse_args()
    if args.mode == "plan":
        p = upstream_graph()
        print(
            json.dumps(
                {
                    "registry_packages": sum(v.source is not None for v in p.values()),
                    "local_packages": len(LOCAL),
                    "lock_sha256": LOCK_SHA,
                    "graph_sha256": GRAPH_SHA,
                }
            )
        )
    elif args.mode == "preflight":
        preflight()
    elif args.workspace is None:
        parser.error("Workspace required")
    elif args.mode == "prepare":
        host_guard(os.environ)
        require(
            args.workspace.name == "workspace", "Expected dedicated workspace input"
        )
        checked_proof_dir(args.workspace.parent, os.environ)
        prepare(args.workspace)
    elif args.mode == "hosted":
        hosted(args.workspace)
    else:
        build(args.workspace)


if __name__ == "__main__":
    main()
