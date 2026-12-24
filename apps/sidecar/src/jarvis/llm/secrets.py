from __future__ import annotations


# Stored encrypted like a key, but a short number that ordinary study text may contain.
_IDENTIFIERS = frozenset({"telegram_api_id"})


class SecretStore:
    """In-memory secrets (API keys). Never persisted by the sidecar and never printed."""

    def __init__(self) -> None:
        self._values: dict[str, str] = {}
        self._generations: dict[str, int] = {}

    def set(self, name: str, value: str) -> None:
        self._values[name] = value
        self._generations[name] = self.generation(name) + 1

    def generation(self, name: str) -> int:
        return self._generations.get(name, 0)

    def get(self, name: str) -> str | None:
        return self._values.get(name)

    def has(self, name: str) -> bool:
        return bool(self._values.get(name))

    def values(self) -> list[str]:
        """Non-empty secret values, for guards that must never let one leak into a file."""
        return [v for n, v in self._values.items() if v and n not in _IDENTIFIERS]

    def names(self) -> list[str]:
        return sorted(n for n, v in self._values.items() if v)

    def __repr__(self) -> str:
        return f"SecretStore(names={self.names()})"

    __str__ = __repr__
