import re
import time
from collections.abc import Callable
from dataclasses import dataclass, replace
from enum import Enum

import numpy as np

from jarvis.core.confirm import parse_answer
from jarvis.core.intent import Intent
from jarvis.core.proposal import chat_reply, to_intents
from jarvis.core.router import route
from jarvis.core.wake import ends_conversation, is_quit
from jarvis.planner import Planner, PlannerBusy, PlannerError, PlannerSetup
from jarvis.speech.stt import is_noise, is_silent
from jarvis.tools.executor import execute
from jarvis.tools.registry import InvalidIntent

CONFIRM_SECONDS = 3.0


class State(Enum):
    IDLE = "idle"
    LISTENING = "listening"
    THINKING = "thinking"
    HEARD = "heard"
    CONFIRMING = "confirming"
    DONE = "done"
    FAILED = "failed"


@dataclass
class Hooks:
    show: Callable[[State, str], None]
    speak: Callable[[str], None]
    transcribe: Callable[[np.ndarray], str]
    listen: Callable[[float], np.ndarray]
    preview_seconds: float = 0.6
    quit: Callable[[], None] = lambda: None
    planner: Planner | None = None
    log: Callable[[str, str], None] = lambda label, text: None
    # Called when the user closes the conversation, so no more follow-up commands are awaited.
    end: Callable[[], None] = lambda: None
    # What is going on right now, such as a video playing, so the model reads "next" right.
    context: Callable[[], str | None] = lambda: None


def _reply(hooks: Hooks, state: State, message: str) -> None:
    hooks.show(state, message)
    hooks.speak(message)


def _hear(hooks: Hooks, audio: np.ndarray) -> str | None:
    if is_silent(audio):
        return None
    hooks.show(State.THINKING, "")
    text = hooks.transcribe(audio)
    return None if is_noise(text) else text


def handle(audio: np.ndarray, hooks: Hooks) -> None:
    try:
        text = _hear(hooks, audio)
        if text is None:
            _reply(hooks, State.FAILED, "I didn't hear anything.")
            return
        _act(text, hooks)
    except Exception:
        _reply(hooks, State.FAILED, "Something went wrong, so I did nothing.")


def handle_text(text: str, hooks: Hooks) -> None:
    try:
        _act(text, hooks)
    except Exception:
        _reply(hooks, State.FAILED, "Something went wrong, so I did nothing.")


def _reason(proposal) -> str:
    if not isinstance(proposal, dict):
        return "not a JSON object"
    args = proposal.get("args")
    keys = sorted(args) if isinstance(args, dict) else type(args).__name__
    return f"reply keys {sorted(proposal)}, argument names {keys}"


# "play X and start typing": the first part runs, then live typing starts once it is done.
_THEN_TYPE = re.compile(r"^(?P<first>.+?)[\s,]+(?:and then|and|then)\s+"
                        r"(?:start|begin) (?:live )?(?:typing|dictation|dictating)\b.*$", re.IGNORECASE)


# Short commands the rules match exactly, answered at once; everything else goes to the model.
INSTANT = {"browser.next", "browser.previous", "browser.scroll", "browser.pause", "browser.enter",
           "browser.open_site", "app.open", "dictation.start", "fs.list_dir", "video.notes_stop",
           "code.accept", "code.reject", "code.last_reply"}
INSTANT_WORDS = 5


def _instant(text: str, intent: Intent | None) -> bool:
    return (intent is not None and intent.tool in INSTANT
            and len(text.split()) <= INSTANT_WORDS and " and " not in f" {text.lower()} ")


_TYPE_IN_SEARCH = re.compile(r"^(?:(?:okay|ok|now|so|and|please)\s+)*(?:start\s+)?typ(?:e|ing)\s+"
                             r"(?:in|into|on)\s+(?:the\s+)?search(?:\s+(?:bar|box|field))?\W*$",
                             re.IGNORECASE)


_SEARCH_THEN_TYPE = [Intent("browser.focus_search", {}), Intent("dictation.start", {})]


def rules(text: str) -> list[Intent]:
    """What the rules make of the sentence: one command, a command then live typing, or nothing."""
    if _TYPE_IN_SEARCH.match(" ".join(re.sub(r"[,.!?]", " ", text).split())):
        return list(_SEARCH_THEN_TYPE)
    intent = route(text)
    if intent is not None:
        return [intent]
    both = _THEN_TYPE.match(" ".join(text.split()))
    first = route(both["first"]) if both else None
    return [first, Intent("dictation.start", {})] if first else []


def _plan(text: str, hooks: Hooks, ruled: list[Intent]) -> list[Intent]:
    """The model's steps once each passes the same checks as the router. When the model can't
    be reached, the rules' answer if they had one, else nothing after saying why."""
    if hooks.planner is None:
        if not ruled:
            _reply(hooks, State.FAILED, "Sorry, I didn't catch that.")
        return ruled
    try:
        proposal = hooks.planner.propose(text, hooks.context())
    except PlannerError as error:
        if ruled:
            hooks.log("rules", f"model unavailable ({type(error).__name__}), used the rules")
            return ruled
        if isinstance(error, PlannerBusy):
            _reply(hooks, State.FAILED, "The language model is busy right now, so I did nothing.")
        elif isinstance(error, PlannerSetup):
            _reply(hooks, State.FAILED, "The language model refused my request. Check its key and model name.")
        else:
            _reply(hooks, State.FAILED, "I couldn't reach the language model, so I did nothing.")
        return []
    try:
        intents = to_intents(proposal)
    except (InvalidIntent, PermissionError) as error:
        # Tool name and reason only; never the transcript or argument values.
        tool = proposal.get("tool") if isinstance(proposal, dict) else None
        hooks.log("refused", f"{tool if isinstance(tool, str) else type(proposal).__name__}: "
                             f"{type(error).__name__}, {_reason(proposal)}")
        if ruled:
            return ruled
        _reply(hooks, State.FAILED, "The language model suggested something I can't do, so I did nothing.")
        return []
    if not intents:
        reply = chat_reply(proposal)
        if reply:
            _reply(hooks, State.DONE, reply)
        else:
            _reply(hooks, State.FAILED, "Sorry, I didn't catch that.")
    return intents


def _act(text: str, hooks: Hooks) -> None:
    if is_quit(text, addressed=True) or ends_conversation(text, addressed=True):
        hooks.log(State.HEARD.value, text)
    if is_quit(text, addressed=True):
        _reply(hooks, State.DONE, "Goodbye.")
        hooks.quit()
        return
    if ends_conversation(text, addressed=True):
        _reply(hooks, State.DONE, "Okay.")
        hooks.end()
        return
    hooks.show(State.HEARD, text)
    ruled = rules(text)
    quick = (len(ruled) == 1 and _instant(text, ruled[0])) or ruled == _SEARCH_THEN_TYPE
    intents = ruled if quick else _plan(text, hooks, ruled)
    if len(intents) > 1:
        hooks.log("plan", " then ".join(intent.tool for intent in intents))
    for intent in intents:
        if not _run(intent, hooks):
            return


def _run(intent: Intent, hooks: Hooks) -> bool:
    """One step, spoken; False when it failed or was declined, so the steps after it don't run."""
    # Leave the transcript on screen long enough to spot a mishearing before anything runs.
    time.sleep(hooks.preview_seconds)
    if intent.tool == "web.research":
        hooks.show(State.THINKING, f"Looking up {intent.args['topic']}\u2026")
    elif intent.tool == "video.notes_stop":
        hooks.show(State.THINKING, "Writing your video notes\u2026")
    elif intent.tool in ("video.notes_current", "video.notes_file"):
        hooks.show(State.THINKING, "Listening to the video\u2026 this can take a few minutes.")

    result = execute(intent)
    if not result.needs_confirmation:
        _reply(hooks, State.DONE if result.ok else State.FAILED, result.message)
        return result.ok

    _reply(hooks, State.CONFIRMING, result.message)
    hooks.show(State.LISTENING, "Say yes or no.")
    answer = _hear(hooks, hooks.listen(CONFIRM_SECONDS))
    if answer is not None and parse_answer(answer) is True:
        confirmed = execute(replace(intent, confirm=True))
        _reply(hooks, State.DONE if confirmed.ok else State.FAILED, confirmed.message)
        return confirmed.ok
    _reply(hooks, State.DONE, "Okay, I left it as it was.")
    return False
