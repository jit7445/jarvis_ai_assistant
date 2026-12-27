import os
from collections.abc import Callable

from jarvis import config
from jarvis.tools import browser


class Typist:
    """Keeps the page showing the latest guess: a revised word costs a few backspaces, not a
    retype of everything."""

    def __init__(self, keys: Callable[[int, str], str] = browser.replace_tail,
                 max_chars: int = config.DICTATION_MAX_CHARS) -> None:
        self._keys = keys
        self._max = max_chars
        self.typed = ""

    def show(self, text: str) -> str:
        """Make the typed text read `text`; "done", or why it couldn't ("elsewhere", ...)."""
        text = text[:self._max]
        same = os.path.commonprefix([self.typed, text])
        delete, add = len(self.typed) - len(same), text[len(same):]
        if not delete and not add:
            return "done"
        outcome = self._keys(delete, add)
        if outcome == "done":
            self.typed = text
        return outcome
