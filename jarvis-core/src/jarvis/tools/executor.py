import subprocess
from collections.abc import Callable
from typing import Any

from jarvis.core.intent import Intent
from jarvis.core.result import Result
from jarvis import coding, dictation, research, video
from jarvis.video import live
from jarvis.tools import apps, browser, fs
from jarvis.tools.registry import InvalidIntent, check


def _open_app(args: dict[str, Any], _: bool) -> Result:
    try:
        return apps.open_app(args["app_name"])
    except PermissionError:
        return Result(False, "That app isn't on my list, so I didn't open it.")
    except (subprocess.SubprocessError, OSError):
        return Result(False, "I couldn't open that app.")


def _browser(action: Callable[[], Result]) -> Result:
    try:
        return action()
    except PermissionError:
        return Result(False, "That site isn't on my list, so I didn't open it.")
    except (subprocess.SubprocessError, OSError):
        return Result(False, "I couldn't open the browser.")


def _start_dictation() -> Result:
    dictation.request()
    return Result(True, "Okay, I'll type what you say. Say \u201cstop typing\u201d when you're done.")


_HANDLERS: dict[str, Callable[[dict[str, Any], bool], Result]] = {
    "fs.make_dir": lambda a, _: fs.make_dir(a["name"]),
    "fs.write_file": lambda a, confirm: fs.write_file(a["name"], a["body"], confirm),
    "fs.read_file": lambda a, _: fs.read_file(a["name"]),
    "fs.list_dir": lambda a, _: fs.list_dir(),
    "fs.delete": lambda a, confirm: fs.delete(a["name"], confirm),
    "fs.delete_all": lambda a, confirm: fs.delete_all(confirm),
    "app.open": _open_app,
    "web.research": lambda a, _: research.run(a["topic"]),
    "browser.open_site": lambda a, _: _browser(lambda: browser.open_site(a["site"])),
    "browser.search": lambda a, _: _browser(lambda: browser.search(a["site"], a["query"])),
    "browser.type": lambda a, _: browser.type_text(a["text"]),
    "browser.enter": lambda a, _: browser.press_enter(),
    "browser.focus_search": lambda a, _: browser.focus_search(),
    "browser.play": lambda a, _: _browser(lambda: browser.play(a["query"])),
    "browser.next": lambda a, _: browser.next_item(),
    "browser.previous": lambda a, _: browser.previous_item(),
    "browser.scroll": lambda a, _: browser.scroll(a["direction"]),
    "browser.pause": lambda a, _: browser.pause(),
    "dictation.start": lambda a, _: _start_dictation(),
    "video.notes_current": lambda a, _: video.notes_current(),
    "video.notes_file": lambda a, _: video.notes_file(a["query"]),
    "video.notes_live": lambda a, _: live.start(),
    "video.notes_stop": lambda a, _: live.stop(),
    "code.open_repo": lambda a, _: coding.open_repo(a["name"]),
    "code.ask_claude": lambda a, confirm: coding.ask(a["prompt"], confirm),
    "code.review": lambda a, confirm: coding.review(confirm),
    "code.accept": lambda a, _: coding.decide(True),
    "code.reject": lambda a, _: coding.decide(False),
    "code.last_reply": lambda a, _: coding.last_reply(),
}


def execute(intent: Intent) -> Result:
    try:
        check(intent)
    except InvalidIntent:
        return Result(False, "I didn't understand that, so I did nothing.")
    handler = _HANDLERS.get(intent.tool)
    if handler is None:
        return Result(False, "I can't do that yet.")
    try:
        return handler(intent.args, intent.confirm)
    except PermissionError:
        return Result(False, "I can only work inside your workspace, so I did nothing.")
    except FileNotFoundError:
        return Result(False, "Your workspace folder is missing, so I did nothing.")
    except OSError:
        return Result(False, "That didn't work, and nothing was changed.")
