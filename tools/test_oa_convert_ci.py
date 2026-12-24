"""Offline tests for the hosted converter proof orchestration; no downloads or Rust."""

import hashlib
import io
import json
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path

import oa_convert_ci as proof


def package_archive(members):
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode="w:gz") as tar:
        for name, data, kind in members:
            info = tarfile.TarInfo(name)
            info.type = kind
            info.size = len(data)
            if kind == tarfile.SYMTYPE:
                info.linkname = "/outside"
            tar.addfile(info, io.BytesIO(data))
    payload = raw.getvalue()
    p = proof.Package(
        "fixture", "1.0.0", proof.REGISTRY, hashlib.sha256(payload).hexdigest(), ()
    )
    return p, payload


def good_members():
    return [
        (
            "fixture-1.0.0/Cargo.toml",
            b'[package]\nname="fixture"\nversion="1.0.0"\n',
            tarfile.REGTYPE,
        ),
        ("fixture-1.0.0/src/lib.rs", b"pub fn synthetic() {}", tarfile.REGTYPE),
    ]


class ProofTests(unittest.TestCase):
    def test_exact_upstream_lock_closure(self):
        pinned = proof.upstream_graph()
        self.assertEqual(len(pinned), 137)
        self.assertEqual(sum(p.source == proof.REGISTRY for p in pinned.values()), 134)
        self.assertEqual(
            {key for key, p in pinned.items() if p.source is None}, proof.LOCAL
        )

    def test_resolution_rejects_unpinned_version_checksum_and_edge(self):
        raw = b"""
version=4
[[package]]
name="oa-convert"
version="0.1.0"
dependencies=["oa-charset","oa-names","fixture"]
[[package]]
name="oa-charset"
version="0.1.0"
[[package]]
name="oa-names"
version="0.1.0"
[[package]]
name="fixture"
version="1.0.0"
source="registry+https://github.com/rust-lang/crates.io-index"
checksum="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
"""
        pinned, _ = proof.graph(raw)
        self.assertEqual(proof.verified_resolution(raw, pinned), pinned)
        for bad in (
            raw.replace(b"1.0.0", b"1.0.1"),
            raw.replace(b"aaaa", b"bbbb", 1),
            raw.replace(b'source="registry+', b'source="git+'),
            raw.replace(
                b'dependencies=["oa-charset","oa-names","fixture"]',
                b'dependencies=["oa-charset","oa-names"]',
            ),
        ):
            with self.assertRaises(proof.ProofError):
                proof.verified_resolution(bad, pinned)

    def test_safe_checksum_tar_and_reject_escape_special_duplicate(self):
        p, raw = package_archive(good_members())
        with tempfile.TemporaryDirectory() as dir:
            root = Path(dir)
            proof.safe_extract(p, raw, root, 1000000, 100)
            proof.verify_vendored(root, {p.key: p})
            with self.assertRaises(proof.ProofError):
                proof.safe_extract(p, raw + b"x", root, 1000000, 100)
        for extra in [
            ("fixture-1.0.0/../outside", b"escape", tarfile.REGTYPE),
            ("fixture-1.0.0/link", b"", tarfile.SYMTYPE),
            ("fixture-1.0.0/src/lib.rs", b"duplicate", tarfile.REGTYPE),
            ("fixture-1.0.0/.cargo-checksum.json", b"fake", tarfile.REGTYPE),
        ]:
            p, raw = package_archive(good_members() + [extra])
            with tempfile.TemporaryDirectory() as dir:
                root = Path(dir)
                with self.assertRaises(proof.ProofError):
                    proof.safe_extract(p, raw, root, 1000000, 100)
                self.assertEqual(list(root.iterdir()), [])

    def test_converter_adapter_exact_and_rejects_warnings_and_locator_invention(self):
        segment = {
            "role": "body",
            "type": "text",
            "locator": {"paragraph": 1},
            "text": "Synthetic.",
        }
        good = {"format": "docx", "segments": [segment]}
        self.assertEqual(
            json.loads(proof.adapt(json.dumps(good).encode())),
            [{"ordinal": 1, "text": "Synthetic."}],
        )
        for bad in (
            {**good, "warnings": ["damaged"]},
            {**good, "segments": [{**segment, "locator": {"paragraph": 1, "page": 1}}]},
            {**good, "segments": [{**segment, "role": "heading"}]},
        ):
            with self.assertRaises(proof.ProofError):
                proof.adapt(json.dumps(bad).encode())
        gapped = proof.adapt(
            json.dumps(
                {
                    "format": "docx",
                    "segments": [
                        segment,
                        {**segment, "locator": {"paragraph": 2}, "text": "Third."},
                    ],
                }
            ).encode()
        )
        self.assertEqual(json.loads(gapped)[1]["ordinal"], 2)
        self.assertEqual(
            proof.fixture((["First."], [], ["Third."])),
            proof.fixture((["First."], [], ["Third."])),
        )

    def test_exact_ref_and_minimal_namespace_mounts(self):
        proof.host_guard({"GITHUB_ACTIONS": "true", "GITHUB_REF": proof.PROOF_REF})
        for wrong in ("refs/heads/main", "refs/pull/1/merge", "refs/tags/proof"):
            with self.assertRaises(proof.ProofError):
                proof.host_guard({"GITHUB_ACTIONS": "true", "GITHUB_REF": wrong})
        argv = proof.sandbox_command(
            Path("/runner/temp/private-proof"),
            Path("/home/runner/.rustup/toolchains/pinned"),
            Path("/opt/hostedtoolcache/Python/3.12/x64"),
            Path("bin/python3.12"),
        )
        for flag in (
            "--unshare-all",
            "--unshare-user",
            "--disable-userns",
            "--die-with-parent",
            "--clearenv",
            "--new-session",
            "--no-new-privs",
        ):
            self.assertIn(flag, argv)
        self.assertNotIn("--share-net", argv)
        self.assertNotIn("sudo", argv)
        readonly = {
            argv[i + 1]: argv[i + 2] for i, x in enumerate(argv) if x == "--ro-bind"
        }
        writable = {
            argv[i + 1]: argv[i + 2] for i, x in enumerate(argv) if x == "--bind"
        }
        self.assertEqual(
            writable,
            {
                "/runner/temp/private-proof/build": "/workspace",
                "/runner/temp/private-proof/cargo": "/cargo",
                "/runner/temp/private-proof/target": "/target",
            },
        )
        for forbidden in (
            "/",
            "/home",
            "/proc",
            "/runner/temp",
            "/home/runner",
            str(proof.ROOT),
        ):
            self.assertNotIn(forbidden, readonly)
            self.assertNotIn(forbidden, writable)
        self.assertEqual(
            readonly[str(proof.ROOT / "tools/oa_convert_ci.py")],
            "/proof/tools/oa_convert_ci.py",
        )
        self.assertEqual(
            readonly[str(proof.UPSTREAM)],
            "/proof/third_party/ontology-anything/upstream",
        )
        env = {argv[i + 1]: argv[i + 2] for i, x in enumerate(argv) if x == "--setenv"}
        self.assertFalse(any(k.startswith(("GITHUB_", "ACTIONS_")) for k in env))
        self.assertEqual(env["CARGO_NET_OFFLINE"], "true")
        workflow = (proof.ROOT / ".github/workflows/oa-convert-proof.yml").read_text()
        self.assertIn("if: github.ref == '" + proof.PROOF_REF + "'", workflow)
        self.assertNotIn("upload-artifact", workflow)
        self.assertNotIn("sudo unshare", workflow)

    def test_raw_output_is_bounded_not_emitted_and_command_markers_escaped(self):
        value = {"license": "::error::fake command\n##[warning]fake"}
        text = proof.safe_log(value)
        self.assertNotIn("::", text)
        self.assertNotIn("##[", text)
        self.assertNotIn("\n", text.replace(r"\n", ""))
        self.assertEqual(json.loads(text), value)
        out = proof.bounded_command(
            [sys.executable, "-c", "print('::warning::fake')"],
            timeout=3,
            stdout_limit=64,
        )
        self.assertIn(b"::warning::fake", out)
        with self.assertRaises(proof.ProofError):
            proof.bounded_command(
                [sys.executable, "-c", "print('x'*10000)"], timeout=3, stdout_limit=64
            )

    def test_dedicated_proof_path_refuses_broad_or_linked_directories(self):
        with tempfile.TemporaryDirectory() as folder:
            base = Path(folder).resolve()
            proof_dir = base / "oa-convert-proof-AbCd0123"
            proof_dir.mkdir()
            for name in ("workspace", "build", "cargo", "target"):
                (proof_dir / name).mkdir()
            env = {"RUNNER_TEMP": str(base)}
            self.assertEqual(proof.checked_proof_dir(proof_dir, env), proof_dir)
            with self.assertRaises(proof.ProofError):
                proof.checked_proof_dir(base, env)
            (proof_dir / "target").rmdir()
            (proof_dir / "target").symlink_to(base, target_is_directory=True)
            with self.assertRaises(proof.ProofError):
                proof.checked_proof_dir(proof_dir, env)

    def test_host_report_refuses_ancestor_symlinks_and_unapproved_licensing(self):
        from unittest.mock import patch

        with tempfile.TemporaryDirectory() as folder:
            base = Path(folder).resolve()
            proof_dir = base / "proof"
            lock = proof_dir / "build" / "Cargo.lock"
            binary = proof_dir / "target" / proof.TARGET / "release" / "oa-convert"
            lock.parent.mkdir(parents=True)
            binary.parent.mkdir(parents=True)
            lock.write_bytes(b"synthetic resolved lock fixture")
            binary.write_bytes(b"synthetic converter bytes, not executable")
            package = proof.Package("fixture", "1.0.0", proof.REGISTRY, "a" * 64, ())
            data = proof.fixture(
                (["Synthetic first ", "paragraph."], ["नमस्ते practice."])
            )
            segments = [
                {"ordinal": 1, "text": "Synthetic first paragraph."},
                {"ordinal": 2, "text": "नमस्ते practice."},
            ]
            report = {
                "status": "passed",
                "manifest": {
                    "toolchain": proof.TOOLCHAIN,
                    "target": proof.TARGET,
                    "upstream_lock_sha256": proof.LOCK_SHA,
                    "upstream_closure_sha256": proof.GRAPH_SHA,
                    "resolved_lock_sha256": proof.sha(lock.read_bytes()),
                    "packages": [
                        {
                            "name": package.name,
                            "version": package.version,
                            "source": package.source,
                            "checksum": package.checksum,
                            "declared_license": "MIT",
                            "license_file_declared": False,
                            "dependencies": [],
                        }
                    ],
                    "licensing": "Declared metadata only; no transitive license clearance.",
                },
                "synthetic": [
                    {
                        "binary_sha256": proof.sha(binary.read_bytes()),
                        "source_sha256": proof.sha(data),
                        "segment_sha256": proof.sha(
                            json.dumps(
                                segments,
                                ensure_ascii=False,
                                separators=(",", ":"),
                                sort_keys=True,
                            ).encode()
                        ),
                        "positive": "verified synthetic paragraphs",
                    },
                    {"negative": "exact original-text/ordinal control refused"},
                    {"negative": "exact original-text/ordinal control refused"},
                ],
            }
            with patch.object(
                proof, "verified_resolution", return_value={package.key: package}
            ):
                self.assertEqual(
                    proof.validate_report(report, proof_dir)[0], report["manifest"]
                )
                # Both ancestor links point to innocuous synthetic fixtures outside the proof.
                outside = base / "outside-target"
                binary.parent.parent.rename(outside)
                binary.parent.parent.symlink_to(outside, target_is_directory=True)
                with self.assertRaises(proof.ProofError):
                    proof.validate_report(report, proof_dir)
                binary.parent.parent.unlink()
                outside.rename(binary.parent.parent)
                outside_lock = base / "outside-build"
                lock.parent.rename(outside_lock)
                lock.parent.symlink_to(outside_lock, target_is_directory=True)
                with self.assertRaises(proof.ProofError):
                    proof.validate_report(report, proof_dir)
                lock.parent.unlink()
                outside_lock.rename(lock.parent)
                report["manifest"]["licensing"] = "All dependencies fully cleared"
                with self.assertRaises(proof.ProofError):
                    proof.validate_report(report, proof_dir)

    def test_descriptor_read_blocks_link_and_changed_file(self):
        from unittest.mock import patch

        with tempfile.TemporaryDirectory() as folder:
            base = Path(folder).resolve()
            proof_dir = base / "proof"
            proof_dir.mkdir()
            binary = proof_dir / "artifact"
            binary.write_bytes(b"before")
            self.assertEqual(
                proof.host_artifact(binary, proof_dir, 100, capture=True),
                (proof.sha(b"before"), b"before"),
            )
            other = base / "hardlink"
            import os

            os.link(binary, other)
            with self.assertRaises(proof.ProofError):
                proof.host_artifact(binary, proof_dir, 100)
            other.unlink()
            original = os.read
            altered = False

            def read(fd, n):
                nonlocal altered
                data = original(fd, n)
                if data and not altered:
                    altered = True
                    binary.write_bytes(b"changed")
                return data

            with (
                patch.object(proof.os, "read", side_effect=read),
                self.assertRaises(proof.ProofError),
            ):
                proof.host_artifact(binary, proof_dir, 100)
            binary.unlink()
            other.write_bytes(b"outside synthetic")
            binary.symlink_to(other)
            with self.assertRaises(proof.ProofError):
                proof.host_artifact(binary, proof_dir, 100)
