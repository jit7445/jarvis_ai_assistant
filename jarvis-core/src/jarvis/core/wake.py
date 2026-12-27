import re

# Spellings base.en produces for "Jarvis"; a fixed list, not fuzzy matching.
_NAME = r"(?:jarvis|jarviss|jarvish|jervis|javis|jarv is)"
_WAKE = re.compile(
    rf"^[\s\"'.,!?-]*(?:(?:hi|hello|hey|ok|okay)[\s,.!-]+)?{_NAME}\b[\s,.!?:;-]*",
    re.IGNORECASE,
)


def split_wake(transcript: str) -> str | None:
    """The command after a leading wake phrase ("" if there is none), or None without one."""
    if not isinstance(transcript, str):
        return None
    match = _WAKE.match(transcript)
    if match is None:
        return None
    return transcript[match.end():].strip()


_ANYWHERE = re.compile(rf"(?:^|[\s\"'.,!?-])(?:(?:hi|hello|hey|ok|okay)[\s,.!-]+)?{_NAME}\b[\s,.!?:;-]*",
                       re.IGNORECASE)


def find_wake(transcript: str) -> str | None:
    """Like split_wake, but the name may come anywhere: overheard audio is cut into chunks, and
    over music a chunk often starts with the song before the user says "Jarvis"."""
    if not isinstance(transcript, str):
        return None
    matches = list(_ANYWHERE.finditer(transcript))
    if not matches:
        return None
    return transcript[matches[-1].end():].strip()


# Quitting shuts Jarvis down; ending only closes the conversation, and Jarvis waits for its name.
_QUIT_WORD = r"(?:close|quit|exit|shut down|shutdown|turn off)"
_END_WORD = (r"(?:stop|stop listening|that's all|that is all|that's it|never mind|nevermind|cancel"
             r"|go to sleep|sleep|goodbye|good bye|bye|bye bye|thank you|thanks|thank you so much)")
_GREETING = r"(?:(?:hi|hello|hey|ok|okay) )?"


def _patterns(words: str) -> tuple[re.Pattern, re.Pattern]:
    named = re.compile(rf"^(?:{_GREETING}{_NAME} (?:please )?{words}"
                       rf"|(?:please )?{words} (?:the )?{_NAME})(?: please)?$")
    return named, re.compile(rf"^(?:please )?{words}(?: please)?$")


_QUIT, _END = _patterns(_QUIT_WORD), _patterns(_END_WORD)


def _says(transcript: str, patterns: tuple[re.Pattern, re.Pattern], addressed: bool) -> bool:
    """Overheard speech must name Jarvis; once addressed (in a conversation, or after the hotkey)
    the bare words are enough."""
    if not isinstance(transcript, str):
        return False
    text = " ".join(re.sub(r"[^\w\s']", " ", transcript.lower()).split())
    named, bare = patterns
    return bool(named.match(text)) or (addressed and bool(bare.match(text)))


def is_quit(transcript: str, addressed: bool = False) -> bool:
    """Whether the whole sentence asks Jarvis to shut down."""
    return _says(transcript, _QUIT, addressed)


def ends_conversation(transcript: str, addressed: bool = False) -> bool:
    """Whether the whole sentence asks Jarvis to stop listening for more commands."""
    return _says(transcript, _END, addressed)
