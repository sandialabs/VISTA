"""Utilities for generating ZIP archives without buffering the full archive."""

from __future__ import annotations

import io
import queue
import threading
import zipfile
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass

from starlette.responses import StreamingResponse

ZipContent = str | bytes | bytearray | Callable[[], str | bytes | bytearray | None]
ZipStreamWriter = Callable[[io.BufferedIOBase], None]


@dataclass(frozen=True)
class StreamingZipEntry:
    """A ZIP archive member written lazily by :func:`iter_streaming_zip`."""

    arcname: str
    content: ZipContent | ZipStreamWriter
    stream: bool = False


_PUT_POLL_SECONDS = 0.5


class _ConsumerGone(Exception):
    """Raised inside the writer thread when the response stopped reading."""


class StreamingZipAbandoned(RuntimeError):
    """The reader stalled past the idle timeout; the archive is incomplete."""


class _Channel:
    """Bounded queue between the ZIP writer thread and the response reader.

    ``stop`` is set by the reader side (finished, closed, or the response was
    cancelled). ``abandoned`` is set by the writer when the reader took
    nothing for ``idle_timeout`` seconds (``None`` waits forever, as before).
    """

    def __init__(self, stop: threading.Event, idle_timeout: float | None) -> None:
        self.queue: queue.Queue[bytes | BaseException | None] = queue.Queue(maxsize=8)
        self.stop = stop
        self.abandoned = threading.Event()
        self.idle_timeout = idle_timeout

    def put(self, item: bytes | BaseException | None) -> None:
        """Hand ``item`` to the reader, or raise ``_ConsumerGone``."""
        waited = 0.0
        while True:
            if self.stop.is_set():
                raise _ConsumerGone
            if self.idle_timeout is not None and waited >= self.idle_timeout:
                self.abandoned.set()
                raise _ConsumerGone
            try:
                self.queue.put(item, timeout=_PUT_POLL_SECONDS)
                return
            except queue.Full:
                waited += _PUT_POLL_SECONDS


class _QueueWriter(io.RawIOBase):
    """File-like object that forwards ZIP bytes into a queue."""

    def __init__(self, channel: _Channel) -> None:
        super().__init__()
        self._channel = channel
        self._position = 0

    def writable(self) -> bool:
        return True

    def seekable(self) -> bool:
        return False

    def tell(self) -> int:
        return self._position

    def write(self, b: bytes | bytearray | memoryview) -> int:
        chunk = bytes(b)
        self._position += len(chunk)
        if chunk:
            self._channel.put(chunk)
        return len(chunk)

    def flush(self) -> None:
        return None


def _coerce_content(content: ZipContent) -> bytes:
    if callable(content):
        content = content()
    if content is None:
        return b""
    if isinstance(content, str):
        return content.encode("utf-8")
    if isinstance(content, bytearray):
        return bytes(content)
    return content


def iter_streaming_zip(
    entries: Iterable[StreamingZipEntry],
    *,
    compression: int = zipfile.ZIP_DEFLATED,
    stop: threading.Event | None = None,
    idle_timeout: float | None = None,
) -> Iterator[bytes]:
    """Yield a ZIP archive as bytes while entries are written in a background thread.

    ``zipfile.ZipFile`` supports unseekable file-like objects by writing data
    descriptors.  A small queue bridges the blocking writer thread to FastAPI's
    streaming response iterator, so callers do not need a full-archive
    ``BytesIO`` buffer.

    Setting ``stop`` (or closing this generator) releases the writer thread.
    With ``idle_timeout`` the writer also gives up when nothing is read for
    that long, and the reader then raises ``StreamingZipAbandoned`` rather
    than ending a truncated archive as if it were complete.
    """
    channel = _Channel(stop or threading.Event(), idle_timeout)

    def _writer() -> None:
        try:
            with zipfile.ZipFile(
                _QueueWriter(channel), mode="w", compression=compression
            ) as archive:
                for entry in entries:
                    if entry.stream:
                        with archive.open(entry.arcname, mode="w") as member:
                            entry.content(member)
                    else:
                        archive.writestr(entry.arcname, _coerce_content(entry.content))
        except _ConsumerGone:
            return
        except BaseException as exc:  # propagate failures to the response iterator
            try:
                channel.put(exc)
            except _ConsumerGone:
                return
        # Completion marker, bounded like every other put.
        try:
            channel.put(None)
        except _ConsumerGone:
            return

    thread = threading.Thread(target=_writer, name="vista-streaming-zip", daemon=True)
    thread.start()

    try:
        while True:
            try:
                item = channel.queue.get(timeout=_PUT_POLL_SECONDS)
            except queue.Empty:
                if channel.abandoned.is_set():
                    raise StreamingZipAbandoned(
                        "ZIP stream reader stalled; archive aborted"
                    ) from None
                if channel.stop.is_set() or not thread.is_alive():
                    if channel.queue.empty():
                        break
                continue
            if item is None:
                break
            if isinstance(item, BaseException):
                raise item
            yield item
    finally:
        # Runs on normal completion and when the generator is closed: release
        # the writer thread and drop anything it had queued.
        channel.stop.set()
        while True:
            try:
                channel.queue.get_nowait()
            except queue.Empty:
                break
        thread.join(timeout=1)


# Default for StreamingZipResponse: a client that reads nothing for this long
# is treated as gone so its writer thread cannot be parked forever.
WRITER_IDLE_TIMEOUT_SECONDS = 120.0


class StreamingZipResponse(StreamingResponse):
    """``StreamingResponse`` for :func:`iter_streaming_zip` that frees the writer.

    When the client disconnects, Starlette cancels the response task (directly,
    or through ``BaseHTTPMiddleware``) but never closes the body iterator, so
    a generator ``finally`` would not run. Stopping here runs on completion,
    error and cancellation alike.
    """

    def __init__(
        self,
        entries: Iterable[StreamingZipEntry],
        *,
        compression: int = zipfile.ZIP_DEFLATED,
        idle_timeout: float | None = WRITER_IDLE_TIMEOUT_SECONDS,
        **kwargs,
    ) -> None:
        """Stream ``entries``; ``kwargs`` go to ``StreamingResponse``."""
        self._zip_stop = threading.Event()
        super().__init__(
            iter_streaming_zip(
                entries,
                compression=compression,
                stop=self._zip_stop,
                idle_timeout=idle_timeout,
            ),
            media_type="application/zip",
            **kwargs,
        )

    async def __call__(self, scope, receive, send) -> None:
        """Send the response, then always stop the ZIP writer thread."""
        try:
            await super().__call__(scope, receive, send)
        finally:
            self._zip_stop.set()
