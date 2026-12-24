"""The built-in VISTA default inspection dataset shipped under ``test/data``.

One source of truth for the dataset location, its file list (stable order),
the manifest the frontend uses to drive batched loading with progress, and the
zip archive users can download to try Upload Images themselves.
"""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from utils.streaming_zip import StreamingZipEntry

TEST_DATA_ROOT = Path(__file__).resolve().parents[3] / "test" / "data"
DATASET_NAME = "VISTA_default_dataset"
DATASET_ROOT = TEST_DATA_ROOT / DATASET_NAME
REGEX_FILENAME = "regex.txt"
DATASET_EXTENSIONS = frozenset({".jpg", ".jpeg", ".png", ".tif", ".tiff"})
ZIP_FILENAME = f"{DATASET_NAME}.zip"
_COPY_CHUNK_BYTES = 1024 * 1024


@dataclass(frozen=True)
class DatasetFile:
    """One dataset image: absolute path, POSIX path relative to root, size."""

    path: Path
    relative_path: str
    size_bytes: int


def _is_dataset_file(path: Path, root: Path) -> bool:
    if not path.is_file() or path.is_symlink():
        return False
    if path.name == REGEX_FILENAME or path.name.startswith("."):
        return False
    if path.suffix.lower() not in DATASET_EXTENSIONS:
        return False
    # Never follow anything that resolves outside the dataset root.
    return path.resolve().is_relative_to(root.resolve())


@lru_cache(maxsize=4)
def _scan(root: Path) -> tuple[DatasetFile, ...]:
    if not root.is_dir():
        return ()
    files = [
        DatasetFile(
            path=path,
            relative_path=path.relative_to(root).as_posix(),
            size_bytes=path.stat().st_size,
        )
        for path in root.rglob("*")
        if _is_dataset_file(path, root)
    ]
    return tuple(sorted(files, key=lambda item: item.relative_path))


def dataset_files(root: Path | None = None) -> tuple[DatasetFile, ...]:
    """Return every dataset image sorted by relative path (cached per root)."""
    return _scan(root or DATASET_ROOT)


def clear_cache() -> None:
    """Forget cached scans (tests that swap the dataset root use this)."""
    _scan.cache_clear()


def manifest(root: Path | None = None) -> dict:
    """Describe the dataset so a client can load it in ordered batches."""
    files = dataset_files(root)
    return {
        "dataset": DATASET_NAME,
        "total": len(files),
        "total_bytes": sum(item.size_bytes for item in files),
        "files": [
            {"path": item.relative_path, "size": item.size_bytes} for item in files
        ],
    }


def _file_writer(path: Path):
    def _write(member) -> None:
        with path.open("rb") as source:
            while chunk := source.read(_COPY_CHUNK_BYTES):
                member.write(chunk)

    return _write


def zip_entries(root: Path | None = None) -> Iterator[StreamingZipEntry]:
    """Yield zip members under ``VISTA_default_dataset/`` keeping subfolders."""
    for item in dataset_files(root):
        yield StreamingZipEntry(
            arcname=f"{DATASET_NAME}/{item.relative_path}",
            content=_file_writer(item.path),
            stream=True,
        )
