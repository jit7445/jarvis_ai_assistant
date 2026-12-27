"""Which engine turns a spoken command into text, as chosen on the dashboard's Voice page:
whisper or Apple on this Mac, or a model the gateway reaches. Listening for "Jarvis" always
stays on whisper; only a command goes to the chosen engine, and whisper takes over whenever
that engine fails."""
import io
import queue
import time
from collections.abc import Callable

import numpy as np

from jarvis import config, gateway_client
from jarvis.audio.wav import write
from jarvis.speech import stt

ENGINES = ("whisper", "apple", "model")
CACHE_SECONDS = 5.0
MODEL_TIMEOUT_SECONDS = 25.0
APPLE_READY_SECONDS = 5.0
# Apple works faster than real time: the text is done once it stops changing for a moment.
APPLE_SETTLE_SECONDS = 0.8
APPLE_MAX_SECONDS = 8.0
BLOCK = config.SAMPLE_RATE // 10

_cache: tuple[float, str] = (-CACHE_SECONDS, "whisper")


def chosen(clock: Callable[[], float] = time.monotonic) -> str:
    global _cache
    at, engine = _cache
    if clock() - at < CACHE_SECONDS:
        return engine
    try:
        engine = gateway_client.get("/speech-settings", timeout=1.0).json().get("engine")
    except (gateway_client.GatewayError, ValueError, AttributeError):
        engine = "whisper"
    engine = engine if engine in ENGINES else "whisper"
    _cache = (clock(), engine)
    return engine


def transcribe(audio: np.ndarray, log: Callable[[str, str], None] = lambda label, text: None) -> str:
    engine = chosen()
    if engine == "whisper":
        return stt.transcribe(audio)
    text = by_model(audio) if engine == "model" else by_apple(audio)
    if text is None:
        log("fallback", f"{engine} failed, so whisper heard it")
        return stt.transcribe(audio)
    return stt.clean(text)


def by_model(audio: np.ndarray) -> str | None:
    buffer = io.BytesIO()
    write(buffer, config.SAMPLE_RATE, audio)
    try:
        text = gateway_client.post_audio("/transcribe", MODEL_TIMEOUT_SECONDS, buffer.getvalue()).json()["text"]
    except (gateway_client.GatewayError, ValueError, KeyError, TypeError):
        return None
    return text if isinstance(text, str) else None


def by_apple(audio: np.ndarray, make=None, clock: Callable[[], float] = time.monotonic) -> str | None:
    if make is None:
        from jarvis.dictation.engines import AppleEngine as make
    from jarvis.dictation.engines import EngineError
    engine = make()
    try:
        engine.start()
    except EngineError:
        return None
    finals: list[str] = []
    partial = ""
    try:
        if not _ready(engine, clock):
            return None
        for start in range(0, len(audio), BLOCK):
            engine.feed(audio[start:start + BLOCK])
        began = heard = clock()
        changed = False
        while clock() - began < APPLE_MAX_SECONDS and not (changed and clock() - heard > APPLE_SETTLE_SECONDS):
            try:
                kind, text = engine.events.get(timeout=0.05)
            except queue.Empty:
                continue
            if kind in ("error", "closed"):
                return None
            if kind == "partial":
                partial = text
            elif kind == "final":
                finals.append(text)
                partial = ""
            heard, changed = clock(), True
    finally:
        engine.stop()
    while not engine.events.empty():
        kind, text = engine.events.get_nowait()
        if kind == "final":
            finals.append(text)
            partial = ""
    return " ".join(part for part in [*finals, partial] if part).strip()


def _ready(engine, clock) -> bool:
    until = clock() + APPLE_READY_SECONDS
    while clock() < until:
        try:
            kind, _ = engine.events.get(timeout=0.05)
        except queue.Empty:
            continue
        if kind == "ready":
            return True
        if kind in ("error", "closed"):
            return False
    return False
