"""Offline DOCX paragraph conversion contract, not an installed converter.

Only supporting an intentionally small synthetic/plain paragraph OPC subset.
No subprocess, file chooser, public route, or persistence is provided here.
"""

from __future__ import annotations

import hashlib
import io
import json
import re
import stat
import xml.etree.ElementTree as ET
import zipfile
from collections.abc import Callable

MAX_ARCHIVE = 8 * 1024 * 1024
MAX_SEGMENT_BYTES = 128 * 1024
MAX_OUTPUT = 512 * 1024
MAX_PARAGRAPHS = 100
PARTS = {"[Content_Types].xml", "_rels/.rels", "word/document.xml"}
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
P = "{http://schemas.openxmlformats.org/package/2006/relationships}"
CT = "{http://schemas.openxmlformats.org/package/2006/content-types}"
OFFICE_DOCUMENT = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument"
MAIN_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"
XML_SPACE = "{http://www.w3.org/XML/1998/namespace}space"
SHA = re.compile(r"[a-f0-9]{64}\Z")


class ContractError(ValueError):
    """Sanitized failure; never includes document content or runner output."""


def _require(condition: bool) -> None:
    if not condition:
        raise ContractError("Unsupported or mismatched DOCX paragraph evidence.")


def _xml(raw: bytes) -> ET.Element:
    # A narrow UTF-8 subset: refuse declarations that enable alternate
    # encodings, DTD/entity expansion. ElementTree does not fetch entities.
    text = raw.decode("utf-8-sig")
    _require("\x00" not in text and "<!" not in text)
    # Reject processing instructions other than a possible initial XML decl.
    stripped = text.lstrip()
    if stripped.startswith("<?xml "):
        end = stripped.find("?>")
        _require(end >= 0)
        declaration = stripped[:end]
        encoding = re.search(r"encoding\s*=\s*['\"]([^'\"]+)['\"]", declaration)
        _require(encoding is None or encoding.group(1).lower() == "utf-8")
        stripped = stripped[end + 2 :]
    _require("<?" not in stripped)
    return ET.fromstring(text)


def _plain(element: ET.Element) -> None:
    _require(not element.attrib and not (element.text or "").strip() and not (element.tail or "").strip())


def _parts(data: bytes) -> dict[str, bytes]:
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        _require(not archive.comment)
        infos = archive.infolist()
        _require(len(infos) == len(PARTS) and {i.filename for i in infos} == PARTS)
        total = 0
        parts = {}
        for info in infos:
            _require(not info.comment and not info.extra)
            mode = stat.S_IFMT(info.external_attr >> 16)
            _require(mode in (0, stat.S_IFREG) and not info.is_dir() and not (info.flag_bits & 1))
            _require(info.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED))
            total += info.file_size
            _require(
                0 <= info.file_size <= MAX_ARCHIVE
                and total <= MAX_ARCHIVE
                and info.file_size <= max(1, info.compress_size) * 100
            )
            with archive.open(info) as stream:
                raw = stream.read(info.file_size + 1)
            _require(len(raw) == info.file_size)
            parts[info.filename] = raw
        return parts


def _validate_package(parts: dict[str, bytes]) -> None:
    types = _xml(parts["[Content_Types].xml"])
    _require(types.tag == CT + "Types")
    _plain(types)
    expected = {
        (CT + "Default", "rels", "application/vnd.openxmlformats-package.relationships+xml"),
        (CT + "Default", "xml", "application/xml"),
        (CT + "Override", "/word/document.xml", MAIN_TYPE),
    }
    actual = set()
    for child in types:
        _require(not len(child) and not (child.text or "").strip() and not (child.tail or "").strip())
        key = "Extension" if child.tag == CT + "Default" else "PartName"
        _require(set(child.attrib) == {key, "ContentType"})
        actual.add((child.tag, child.attrib[key], child.attrib["ContentType"]))
    _require(len(types) == len(expected) and actual == expected)
    rels = _xml(parts["_rels/.rels"])
    _require(rels.tag == P + "Relationships" and len(rels) == 1)
    _plain(rels)
    rel = rels[0]
    _require(
        rel.tag == P + "Relationship"
        and not len(rel)
        and not (rel.text or "").strip()
        and not (rel.tail or "").strip()
        and set(rel.attrib) == {"Id", "Type", "Target"}
        and bool(rel.attrib["Id"])
        and rel.attrib["Type"] == OFFICE_DOCUMENT
        and rel.attrib["Target"] == "word/document.xml"
    )


def _paragraphs(parts: dict[str, bytes]) -> list[dict]:
    document = _xml(parts["word/document.xml"])
    _require(document.tag == W + "document" and len(document) == 1)
    _plain(document)
    body = document[0]
    _require(body.tag == W + "body" and 0 < len(body) <= MAX_PARAGRAPHS)
    _plain(body)
    segments = []
    total = 0
    for ordinal, paragraph in enumerate(body, 1):
        _require(paragraph.tag == W + "p")
        _plain(paragraph)
        texts = []
        for run in paragraph:
            _require(run.tag == W + "r")
            _plain(run)
            for node in run:
                _require(node.tag == W + "t" and not len(node) and not (node.tail or "").strip())
                _require(
                    set(node.attrib) <= {XML_SPACE} and node.attrib.get(XML_SPACE, "preserve") == "preserve"
                )
                texts.append(node.text or "")
        text = "".join(texts)
        total += len(text.encode("utf-8"))
        _require(total <= MAX_SEGMENT_BYTES and len(text) <= 4000)
        if text.strip():
            segments.append({"ordinal": ordinal, "text": text})
    _require(bool(segments))
    return segments


def _unique_pairs(pairs: list[tuple]) -> dict:
    result = {}
    for key, value in pairs:
        _require(key not in result)
        result[key] = value
    return result


def convert_docx(
    data: bytes,
    *,
    owner_authorized: bool,
    expected_source_sha256: str,
    converter_sha256: str | None = None,
    runner: Callable[[bytes], bytes] | None = None,
) -> dict:
    """Trusted callers may inject a fixture runner; no production runtime.

    The identity is a declared fixture pin, not measurement of an executable.
    No external caller should set owner_authorized directly.
    """
    try:
        _require(owner_authorized is True and type(data) is bytes and 0 < len(data) <= MAX_ARCHIVE)
        source_sha = hashlib.sha256(data).hexdigest()
        _require(isinstance(expected_source_sha256, str) and source_sha == expected_source_sha256)
        if runner is None:
            raise ContractError("DOCX converter runtime unavailable.")
        _require(isinstance(converter_sha256, str) and bool(SHA.fullmatch(converter_sha256)))
        parts = _parts(data)
        _validate_package(parts)
        expected = _paragraphs(parts)
        try:
            output = runner(data)
        except Exception:
            raise ContractError("DOCX fixture converter failed.") from None
        _require(type(output) is bytes and 0 < len(output) <= MAX_OUTPUT)
        segments = json.loads(output.decode("utf-8"), object_pairs_hook=_unique_pairs)
        _require(type(segments) is list and len(segments) == len(expected))
        for segment, source in zip(segments, expected, strict=True):
            _require(
                type(segment) is dict
                and set(segment) == {"ordinal", "text"}
                and type(segment["ordinal"]) is int
                and type(segment["text"]) is str
                and segment == source
            )
        canonical = json.dumps(expected, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode(
            "utf-8"
        )
        return {
            "source_sha256": source_sha,
            "converter_sha256": converter_sha256,
            "segment_sha256": hashlib.sha256(canonical).hexdigest(),
            "segments": expected,
            "provenance": "provisional-docx-paragraph-fixture",
        }
    except ContractError:
        raise
    except Exception:
        # Never pass XML parser diagnostics, runner exception or source text
        # through the contract boundary.
        raise ContractError("Unsupported or mismatched DOCX paragraph evidence.") from None
