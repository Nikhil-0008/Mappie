"""Packaged map assets."""
from __future__ import annotations

from functools import lru_cache
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile


ASSETS_DIR = Path(__file__).resolve().parent.parent / "assets"


@lru_cache(maxsize=1)
def resource_bytes():
    # Pack the files in assets/ into an in-memory ZIP, once.
    buffer = BytesIO()
    with ZipFile(buffer, "w") as package:
        for path in sorted(ASSETS_DIR.rglob("*")):
            if path.is_file():
                package.write(path, path.relative_to(ASSETS_DIR).as_posix())
    return buffer.getvalue()


def resources_zip():
    # Each request gets an independent file cursor for concurrent tile loads.
    return ZipFile(BytesIO(resource_bytes()))
