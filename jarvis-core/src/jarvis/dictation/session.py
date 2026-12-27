import queue
import re
import time
from collections.abc import Callable

from jarvis import config
from jarvis.core.result import Result
from jarvis.dictation.engines import Engine, EngineError
from jarvis.dictation.typist import Typist
from jarvis.tools import browser

# "stop typing", "Jarvis, stop dictation", "stop Jarvis": the words before it are kept.
STOP = re.compile(r"[\s,]*\b(?:(?:hey |ok |okay )?jarvis[,.!]?\s+)?"
                  r"(?:(?:stop|end|finish)\s+(?:typing|dictation|dictating)|stop\s+jarvis)\b.*$",
                  re.IGNORECASE | re.DOTALL)
READY_HINT_SECONDS = 3.0
READY_TIMEOUT_SECONDS = 60.0
LISTENING = "Typing… say “stop typing” when you’re done."
PERMISSION = ("Allow speech recognition for Jarvis Dictation in the dialog macOS is showing, "
              "or in System Settings, Privacy & Security, Speech Recognition.")
ERRORS = {
    "denied": "Speech recognition is turned off for Jarvis Dictation. Turn it on in System "
              "Settings, Privacy & Security, Speech Recognition.",
    "restricted": "Speech recognition is blocked on this Mac.",
    "unsupported": "Apple dictation doesn't support English on this Mac.",
    "no on-device model": "Apple's on-device English model isn't downloaded. Turn on Dictation "
                          "in System Settings, Keyboard, then try again.",
    "no key": "Gemini typing needs a Gemini API key. Add one on the Models page.",
    "off": "Gemini typing isn't switched on. Choose it on the Voice page.",
    "gemini": "Gemini stopped transcribing. Check the key and the Live model on the Voice page.",
}


def _joined(finals: list[str], partial: str) -> str:
    return " ".join(part.strip() for part in [*finals, partial] if part.strip())


def _wanted(text: str) -> tuple[str, bool]:
    """What should be on the page, and whether the user asked to stop."""
    match = STOP.search(text)
    return (text[:match.start()].rstrip(" ,"), True) if match else (text, False)


class Session:
    def __init__(self, engine: Engine, typist: Typist | None = None,
                 show: Callable[[str], None] = lambda text: None,
                 clock: Callable[[], float] = time.monotonic,
                 silence_seconds: float = config.DICTATION_SILENCE_SECONDS,
                 max_seconds: float = config.DICTATION_MAX_SECONDS,
                 interval: float = config.DICTATION_TYPE_INTERVAL) -> None:
        self.engine, self.typist = engine, typist or Typist()
        self._show, self._clock = show, clock
        self._silence, self._max, self._interval = silence_seconds, max_seconds, interval
        self.finals: list[str] = []
        self.partial = ""

    def _next(self, timeout: float):
        try:
            return self.engine.events.get(timeout=timeout)
        except queue.Empty:
            return None, ""

    def _wait_ready(self) -> Result | None:
        started = self._clock()
        hinted = False
        while True:
            kind, text = self._next(0.1)
            if kind == "ready":
                return None
            if kind in ("error", "closed"):
                return Result(False, ERRORS.get(text, "Live typing couldn't start."))
            waited = self._clock() - started
            if waited > READY_TIMEOUT_SECONDS:
                return Result(False, "Live typing didn't start in time.")
            if waited > READY_HINT_SECONDS and not hinted and self.engine.name == "apple":
                self._show(PERMISSION)
                hinted = True

    def run(self) -> Result:
        try:
            self.engine.start()
        except EngineError as error:
            return Result(False, str(error))
        try:
            failed = self._wait_ready()
            if failed:
                return failed
            self._show(LISTENING)
            return self._listen()
        finally:
            self.engine.stop()
            self._finish()

    def _listen(self) -> Result:
        started = heard = typed_at = self._clock()
        dirty = False
        while True:
            kind, text = self._next(0.1)
            now = self._clock()
            if kind == "partial":
                self.partial, heard, dirty = text, now, True
            elif kind == "final":
                self.finals.append(text)
                self.partial, heard, dirty = "", now, True
            elif kind == "error":
                return Result(False, ERRORS.get(text, "Live typing stopped with an error."))
            elif kind == "closed":
                return Result(False, "Live typing stopped unexpectedly.")
            wanted, stop = _wanted(_joined(self.finals, self.partial))
            if dirty and (stop or now - typed_at >= self._interval):
                outcome = self.typist.show(wanted)
                if outcome != "done":
                    return browser.answer(outcome, "")
                self._show(wanted[-120:] or LISTENING)
                typed_at, dirty = now, False
            if stop:
                return Result(True, "Stopped typing.")
            if now - heard > self._silence:
                return Result(True, "Stopped typing: I didn't hear anything for a while.")
            if now - started > self._max:
                return Result(True, "Stopped typing: that's the longest one session can run.")

    def _finish(self) -> None:
        """Words the engine sent while stopping still belong on the page."""
        while True:
            try:
                kind, text = self.engine.events.get_nowait()
            except queue.Empty:
                break
            if kind == "final":
                self.finals.append(text)
                self.partial = ""
            elif kind == "partial":
                self.partial = text
        wanted, _ = _wanted(_joined(self.finals, self.partial))
        if wanted != self.typist.typed:
            self.typist.show(wanted)
