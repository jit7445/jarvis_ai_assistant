"""The engines that turn microphone blocks into ("partial", text) and ("final", text) events.

All three take the same 16 kHz int16 blocks from Jarvis's one microphone stream. feed() is
called from the audio callback, so it only queues; the work happens on each engine's threads.
"""
import json
import queue
import subprocess
import threading
from collections.abc import Callable

import numpy as np

from jarvis import config, gateway_client
from jarvis.audio.listener import Segmenter
from jarvis.speech import stt

Event = tuple[str, str]


class EngineError(Exception):
    """Said to the user as is."""


def _event(line: str) -> Event | None:
    try:
        message = json.loads(line)
    except ValueError:
        return None
    if not isinstance(message, dict) or len(message) != 1:
        return None
    (kind, text), = message.items()
    if kind not in ("ready", "partial", "final", "error"):
        return None
    return kind, text if isinstance(text, str) else ""


class Engine:
    name = ""

    def __init__(self) -> None:
        self.events: queue.Queue[Event] = queue.Queue()
        self._blocks: queue.Queue[np.ndarray | None] = queue.Queue()

    def start(self) -> None:
        raise NotImplementedError

    def feed(self, block: np.ndarray) -> None:
        self._blocks.put(block)

    def stop(self) -> None:
        self._blocks.put(None)


class WhisperEngine(Engine):
    """whisper.cpp on this Mac: the phrase so far is transcribed again every PARTIAL_BLOCKS, and
    once more when the speaker pauses."""
    name = "whisper"
    PARTIAL_BLOCKS = 8
    MIN_PARTIAL_SAMPLES = config.SAMPLE_RATE // 2
    # Further behind than this, partials are skipped so the text catches up with the voice.
    MAX_BACKLOG = 3

    def __init__(self, transcribe: Callable[[np.ndarray], str] = stt.transcribe) -> None:
        super().__init__()
        self._transcribe = transcribe
        self._segmenter = Segmenter()
        self._thread = threading.Thread(target=self._run, daemon=True)

    def start(self) -> None:
        self._thread.start()
        self.events.put(("ready", ""))

    def stop(self) -> None:
        super().stop()
        self._thread.join(timeout=30)

    def _say(self, kind: str, audio: np.ndarray) -> None:
        text = self._transcribe(audio)
        if text and not stt.is_noise(text):
            self.events.put((kind, text))

    def _run(self) -> None:
        since = 0
        while True:
            block = self._blocks.get()
            if block is None:
                rest = self._segmenter.current()
                if rest is not None:
                    self._say("final", rest)
                return
            utterance = self._segmenter.feed(block)
            if utterance is not None:
                self._say("final", utterance)
                since = 0
                continue
            if not self._segmenter.active:
                continue
            since += 1
            if since >= self.PARTIAL_BLOCKS and self._blocks.qsize() <= self.MAX_BACKLOG:
                heard = self._segmenter.current()
                if heard is not None and heard.size >= self.MIN_PARTIAL_SAMPLES:
                    self._say("partial", heard)
                    since = 0


class _Streaming(Engine):
    """An engine at the other end of a byte stream: blocks out, JSON lines of events back."""

    def __init__(self) -> None:
        super().__init__()
        self._threads: list[threading.Thread] = []

    def _send(self, data: bytes) -> None:
        raise NotImplementedError

    def _close(self) -> None:
        raise NotImplementedError

    def _writer(self) -> None:
        while True:
            block = self._blocks.get()
            if block is None:
                break
            try:
                self._send(block.astype(np.int16).tobytes())
            except Exception:
                break
        try:
            self._close()
        except Exception:
            pass

    def _spawn(self, target: Callable[[], None]) -> None:
        thread = threading.Thread(target=target, daemon=True)
        thread.start()
        self._threads.append(thread)


class AppleEngine(_Streaming):
    """Apple's on-device recogniser, through the jarvis-dictate helper (see dictation-helper/)."""
    name = "apple"

    def __init__(self, helper=config.DICTATE_HELPER, popen=subprocess.Popen) -> None:
        super().__init__()
        self._helper, self._popen = helper, popen
        self._process = None

    def start(self) -> None:
        if not self._helper.exists():
            raise EngineError("Apple dictation isn't installed yet. Run "
                              "jarvis-core/dictation-helper/build.sh, then try again.")
        self._process = self._popen([str(self._helper)], stdin=subprocess.PIPE,
                                    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        self._spawn(self._reader)
        self._spawn(self._writer)

    def _send(self, data: bytes) -> None:
        self._process.stdin.write(data)
        self._process.stdin.flush()

    def _close(self) -> None:
        self._process.stdin.close()

    def _reader(self) -> None:
        for line in self._process.stdout:
            event = _event(line.decode("utf-8", "replace"))
            if event is not None:
                self.events.put(event)
        self.events.put(("closed", ""))

    def stop(self) -> None:
        super().stop()
        if self._process is None:
            return
        for thread in self._threads:
            thread.join(timeout=5)
        try:
            self._process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self._process.kill()


class GeminiEngine(_Streaming):
    """Gemini Live, through the gateway, which holds the key and the connection to Google."""
    name = "gemini"

    def __init__(self, connect=None) -> None:
        super().__init__()
        self._connect = connect
        self._socket = None

    def start(self) -> None:
        secret = gateway_client.token()
        if not secret:
            raise EngineError("Gemini typing needs the gateway. Start Jarvis with scripts/dev.sh.")
        connect = self._connect
        if connect is None:
            from websockets.sync.client import connect
        url = f"ws://{config.LOCALHOST}:{config.GATEWAY_PORT}/dictation-stream"
        try:
            self._socket = connect(url, additional_headers={config.TOKEN_HEADER: secret},
                                   open_timeout=10)
        except Exception:
            raise EngineError("I couldn't reach the gateway for Gemini typing.") from None
        self._spawn(self._reader)
        self._spawn(self._writer)

    def _send(self, data: bytes) -> None:
        self._socket.send(data)

    def _close(self) -> None:
        # Tells the gateway the audio has ended; it sends the last words, then closes.
        self._socket.send(json.dumps({"end": True}))

    def _reader(self) -> None:
        try:
            for message in self._socket:
                if isinstance(message, str):
                    event = _event(message)
                    if event is not None:
                        self.events.put(event)
        except Exception:
            pass
        self.events.put(("closed", ""))

    def stop(self) -> None:
        super().stop()
        if self._socket is None:
            return
        for thread in self._threads:
            thread.join(timeout=5)
        try:
            self._socket.close()
        except Exception:
            pass


def _remote(audio: np.ndarray) -> str:
    from jarvis.speech import commands
    text = commands.by_model(audio)
    # A failed request must not lose the words: whisper hears that phrase instead.
    return stt.transcribe(audio) if text is None else stt.clean(text)


class ModelEngine(WhisperEngine):
    """The speech model chosen on the Voice page (such as Groq's whisper-large-v3-turbo), through
    the gateway, the same way as local whisper: the phrase so far, sent again as it grows."""
    name = "model"

    def __init__(self, transcribe: Callable[[np.ndarray], str] = _remote) -> None:
        super().__init__(transcribe)


ENGINES = {"apple": AppleEngine, "whisper": WhisperEngine, "gemini": GeminiEngine, "model": ModelEngine}


def make(name: str) -> Engine:
    return ENGINES.get(name, WhisperEngine)()
