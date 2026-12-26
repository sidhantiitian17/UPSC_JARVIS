"""Pinned optional CPU embedding adapters. No download, remote code, or model hub calls."""

from __future__ import annotations

import math
import os
import re
import stat
from dataclasses import dataclass
from functools import lru_cache
from hashlib import sha256
from pathlib import Path, PureWindowsPath
from threading import Lock

MODEL_ENV = "JARVIS_LOCAL_ONNX_MODEL"
DIRECTORY_ENV = "JARVIS_LOCAL_ONNX_DIR"
ENCODER_VERSION = "masked-mean-unit-v1"


@dataclass(frozen=True)
class Pin:
    repo: str
    revision: str
    graph: str
    graph_bytes: int
    graph_sha: str
    tokenizer_bytes: int
    tokenizer_sha: str
    tokens: int
    prefix: bool
    license: str


PINS = {
    "e5-small-fp32": Pin(
        "intfloat/multilingual-e5-small",
        "614241f622f53c4eeff9890bdc4f31cfecc418b3",
        "onnx/model.onnx",
        470268510,
        "ca456c06b3a9505ddfd9131408916dd79290368331e7d76bb621f1cba6bc8665",
        17082730,
        "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39",
        512,
        True,
        "MIT",
    ),
    "minilm-avx2-int8": Pin(
        "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2",
        "e8f8c211226b894fcb81acc59f3b34ba3efd5f42",
        "onnx/model_quint8_avx2.onnx",
        118453870,
        "98a01d88b7de996cdea58c32ca71208c09968d143798814b2ea09d3439dc334f",
        9081518,
        "2c3387be76557bd40970cec13153b3bbf80407865484b209e655e5e4729076b8",
        128,
        False,
        "Apache-2.0",
    ),
}


class ModelError(ValueError):
    """Inference was unavailable; no vector generation may be completed with missing results."""


def _windows_drive_type(anchor: str) -> int:
    import ctypes

    drive_type = ctypes.WinDLL("kernel32", use_last_error=True).GetDriveTypeW
    drive_type.argtypes = (ctypes.c_wchar_p,)
    drive_type.restype = ctypes.c_uint
    return drive_type(anchor)


def _validate_windows_path(raw: str) -> None:
    if not re.match(r"^[A-Za-z]:[/\\]", raw) or re.search(r'[<>:"|?*]', raw[2:]):
        raise ValueError("Not an ordinary local Windows path")
    parts = re.split(r"[/\\]", raw[3:]) if len(raw) > 3 else []
    reserved = r"^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)"
    if any(
        not part or part in (".", "..") or part.endswith((".", " ")) or re.match(reserved, part, re.I)
        for part in parts
    ):
        raise ValueError("Not an ordinary local Windows path")
    # Before any lstat or resolution: refuse mapped/remotely hosted drives.
    try:
        if _windows_drive_type(PureWindowsPath(raw).anchor) not in (2, 3):
            raise ValueError("Not a supported local Windows drive")
    except (AttributeError, OSError) as exc:
        raise ValueError("Local Windows drive cannot be verified") from exc


def validate_local_path_spelling(raw: str) -> None:
    if not raw or len(raw) > 4096 or any(ord(char) < 32 for char in raw):
        raise ValueError("Not an ordinary local path")
    if os.name == "nt":
        _validate_windows_path(raw)
    else:
        parts = raw[1:].split("/") if raw != "/" else []
        if (
            not raw.startswith("/")
            or "\\" in raw
            or any(not part or part in (".", "..") for part in parts)
            or (parts and parts[0] in ("dev", "proc", "sys"))
        ):
            raise ValueError("Not an ordinary local path")


def canonical_local_path(path: Path, *, directory: bool = False) -> os.stat_result:
    """Check ancestors from root outward, before resolving/link traversal.

    This is a conservative local-path guard, not containment against a concurrent,
    privileged filesystem writer. POSIX mount geography is not attested.
    """
    validate_local_path_spelling(str(path))
    reparse = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)
    for component in reversed(path.parents):
        info = component.lstat()
        if not stat.S_ISDIR(info.st_mode) or getattr(info, "st_file_attributes", 0) & reparse:
            raise ValueError("Linked or non-directory ancestor")
    info = path.lstat()
    if not (stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)) or (
        getattr(info, "st_file_attributes", 0) & reparse
    ):
        raise ValueError("Not a regular local path")
    if os.path.normcase(str(path.resolve(strict=True))) != os.path.normcase(str(path)):
        raise ValueError("Noncanonical or linked path")
    return info


def _identity(path: Path) -> tuple[int, int, int, int, int]:
    if path.suffix.lower() not in (".onnx", ".json"):
        raise ValueError("Not a supported local model file")
    before = canonical_local_path(path)
    return before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns, before.st_ctime_ns


def pinned_file(path: Path, size: int, digest: str) -> bytes:
    identity = _identity(path)
    if identity[2] != size:
        raise ValueError("Model size does not match pin")
    flags = os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0)
    flags |= getattr(os, "O_NONBLOCK", 0)
    with os.fdopen(os.open(path, flags), "rb") as stream:
        before = os.fstat(stream.fileno())
        if not stat.S_ISREG(before.st_mode) or (before.st_dev, before.st_ino) != identity[:2]:
            raise ValueError("Model identity changed")
        raw = stream.read(size + 1)
        if len(raw) != size or sha256(raw).hexdigest() != digest or _identity(path) != identity:
            raise ValueError("Model content does not match pin")
    return raw


class OnnxEmbedding:
    dimensions = 384
    requires_index = True
    batch_size = 8  # Bound each explicit DB update and tensor allocation.

    def __init__(self, key: str, directory: Path):
        # Optional imports deliberately occur only when the owner selects a pinned local model.
        import numpy as np
        import onnxruntime as ort
        from tokenizers import Tokenizer
        from tokenizers import __version__ as tokenizer_version

        pin = PINS[key]
        tokenizer = Tokenizer.from_str(
            pinned_file(directory / "tokenizer.json", pin.tokenizer_bytes, pin.tokenizer_sha).decode("utf-8")
        )
        tokenizer.enable_truncation(max_length=pin.tokens)
        pad = tokenizer.token_to_id("<pad>")
        if pad is None:
            raise ValueError("Missing pad token")
        tokenizer.enable_padding(pad_id=pad, pad_token="<pad>")
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 2
        opts.inter_op_num_threads = 1
        opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        opts.log_severity_level = 3
        # Bytes-only graph loading also avoids resolving external weights by path.
        session = ort.InferenceSession(
            pinned_file(directory / "model.onnx", pin.graph_bytes, pin.graph_sha),
            sess_options=opts,
            providers=["CPUExecutionProvider"],
        )
        if session.get_providers() != ["CPUExecutionProvider"]:
            raise ValueError("Not a CPU-only model session")
        self.inputs = {item.name for item in session.get_inputs()}
        self.outputs = {item.name for item in session.get_outputs()}
        if (
            not {"input_ids", "attention_mask"} <= self.inputs
            or not self.inputs <= {"input_ids", "attention_mask", "token_type_ids"}
            or "last_hidden_state" not in self.outputs
        ):
            raise ValueError("Unexpected model graph interface")
        self.name = key
        self.pin = pin
        self.np = np
        self.session = session
        self.tokenizer = tokenizer
        self.lock = Lock()
        self.digest = sha256(
            f"{ENCODER_VERSION}:{pin.revision}:{pin.graph_sha}:{pin.tokenizer_sha}:"
            f"ort={ort.__version__}:numpy={np.__version__}:tokenizers={tokenizer_version}".encode()
        ).hexdigest()

    def embed_many(self, texts: list[str], *, is_query: bool = False) -> list[tuple[float, ...] | None]:
        if not texts or len(texts) > self.batch_size or any(not isinstance(text, str) for text in texts):
            raise ModelError("Invalid local model batch")
        prefix = ("query: " if is_query else "passage: ") if self.pin.prefix else ""
        np = self.np
        try:
            with self.lock:
                encoded = self.tokenizer.encode_batch([prefix + text[:4096] for text in texts])
                mask = np.asarray([item.attention_mask for item in encoded], dtype=np.int64)
                inputs = {
                    "input_ids": np.asarray([item.ids for item in encoded], dtype=np.int64),
                    "attention_mask": mask,
                }
                if "token_type_ids" in self.inputs:
                    inputs["token_type_ids"] = np.asarray([item.type_ids for item in encoded], dtype=np.int64)
                hidden = self.session.run(["last_hidden_state"], inputs)[0]
                if hidden.shape != (*mask.shape, self.dimensions):
                    raise ModelError("Unexpected model output shape")
                pooled = (hidden * mask[:, :, None]).sum(axis=1) / mask.sum(axis=1)[:, None]
                norms = np.linalg.norm(pooled, axis=1)
                if not np.isfinite(pooled).all() or not all(math.isfinite(x) and x > 0 for x in norms):
                    raise ModelError("Invalid local model output")
                return [tuple(map(float, row)) for row in pooled / norms[:, None]]
        except Exception as exc:
            # Never leave a successful-looking partial generation after a runtime failure.
            raise ModelError("Local model inference did not complete.") from exc

    def embed(self, text: str, *, is_query: bool = False) -> tuple[float, ...] | None:
        return self.embed_many([text], is_query=is_query)[0]


@lru_cache(maxsize=1)
def _load(key: str, directory: Path, identities: tuple) -> OnnxEmbedding:
    # File metadata is part of the session cache key; bytes are pinned at every session load.
    return OnnxEmbedding(key, directory)


def configured() -> tuple[OnnxEmbedding | None, str]:
    model = os.environ.get(MODEL_ENV)
    directory = os.environ.get(DIRECTORY_ENV)
    if not model and not directory:
        return None, ""
    if model not in PINS or not directory:
        return None, "No supported pinned offline ONNX model is configured."
    try:
        validate_local_path_spelling(directory)
        root = Path(directory)
        return _load(model, root, (_identity(root / "model.onnx"), _identity(root / "tokenizer.json"))), ""
    except Exception:
        # Never expose local file paths or model internals in the UI.
        return None, "The configured local ONNX model/runtime is unavailable. No model was downloaded."
