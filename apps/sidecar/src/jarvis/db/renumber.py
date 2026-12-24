"""Rename one migration to the next free number: `uv run python -m jarvis.db.renumber <name>`.

For use on a feature branch, before release, when another branch took the same number.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from jarvis.db import migrate as migrations
from jarvis.db import pins


def renumber(name: str) -> tuple[Path, Path]:
    """Move `NNNN_<name>.sql` and its pin to the lowest number no other migration uses."""
    files = {path: migrations._FILE.match(path.name) for path in migrations.MIGRATIONS_DIR.glob("*.sql")}
    mine = [path for path, match in files.items() if match and match.group(2) == name]
    if len(mine) != 1:
        raise ValueError(f"expected exactly one migration named {name!r}, found {len(mine)}")
    old = mine[0]
    taken = {int(match.group(1)) for path, match in files.items() if match and path != old}
    free = next(number for number in range(1, len(taken) + 2) if number not in taken)
    new = old.with_name(f"{free:04d}_{name}.sql")
    if new != old:
        old_pin = pins.pin_path(int(old.name[:4]), name)
        old.rename(new)
        if old_pin.exists():
            old_pin.replace(pins.pin_path(free, name))
    return old, new


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m jarvis.db.renumber", description=__doc__)
    parser.add_argument("name", help="migration name without its number, for example ca_digest")
    args = parser.parse_args(argv)
    try:
        old, new = renumber(args.name)
    except (ValueError, OSError) as error:
        print(f"Not renumbered: {error}", file=sys.stderr)
        return 2
    print(f"{old.name} already has the right number" if old == new else f"{old.name} -> {new.name}")
    try:
        for path in pins.write_missing_pins():
            print(f"wrote pin {path.name}")
    except ValueError as error:
        print(f"Another migration still needs renumbering: {error}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
