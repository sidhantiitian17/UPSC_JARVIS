"""Strict JSON at the provider boundary; do not silently resolve duplicated fields."""

from __future__ import annotations

import json
import math


def _object(pairs: list[tuple[str, object]]) -> dict[str, object]:
    values: dict[str, object] = {}
    for key, value in pairs:
        if key in values:
            raise ValueError("duplicate object key")
        values[key] = value
    return values


def _reject_constant(_token: str) -> None:
    raise ValueError("nonstandard numeric constant")


def _finite_float(token: str) -> float:
    value = float(token)
    if not math.isfinite(value):
        raise ValueError("non-finite number")
    return value


def load_wire_json(raw: str | bytes) -> object:
    return json.loads(
        raw, object_pairs_hook=_object, parse_constant=_reject_constant, parse_float=_finite_float
    )
