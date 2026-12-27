import re
import subprocess
import threading
import time
from urllib.parse import parse_qs, urlsplit
from urllib.parse import quote, quote_plus

from jarvis import config, gateway_client
from jarvis.core.result import Result

_TYPE = '''on run argv
    tell application "System Events"
        set frontApp to name of first application process whose frontmost is true
        if {%s} does not contain frontApp then return "elsewhere"
        %s
    end tell
    return "done"
end run'''


_NAMES = {"instagram reels": "Instagram Reels", "reels": "Instagram Reels",
          "youtube shorts": "YouTube Shorts", "shorts": "YouTube Shorts", "youtube": "YouTube", "github": "GitHub", "linkedin": "LinkedIn", "chatgpt": "ChatGPT",
          "x": "X", "gmail": "Gmail", "google maps": "Google Maps"}


def _name(key: str) -> str:
    return _NAMES.get(key, key.title())


def _site(spoken: str) -> str:
    key = " ".join(str(spoken).lower().replace(".com", "").split()).removeprefix("the ")
    key = key.removesuffix(" website").removesuffix(" site")
    if key not in config.SITES:
        raise PermissionError("site not on the list")
    return key


def _open(url: str) -> None:
    try:
        subprocess.run(["open", "-a", config.BROWSER, url], check=True, timeout=10, capture_output=True)
    except subprocess.CalledProcessError:
        # The browser is not installed: the Mac's default browser instead.
        subprocess.run(["open", url], check=True, timeout=10, capture_output=True)


# Sites that start playing sound: a conversation ends once one opens, or the song's words would
# be taken as the next command.
# Only pages that start playing by themselves; a home page or search results play nothing.
MEDIA_SITES = {"instagram reels", "reels", "youtube shorts", "shorts"}
media_started = threading.Event()


def _opened(key: str) -> None:
    if key in MEDIA_SITES:
        media_started.set()


def open_site(spoken: str) -> Result:
    key = _site(spoken)
    _open(config.SITES[key])
    _opened(key)
    return Result(True, f"Opening {_name(key)}.")


def search(spoken_site: str, query: str) -> Result:
    key = _site(spoken_site)
    template = config.SEARCH_URLS.get(key)
    if template is None:
        return Result(False, f"I can open {_name(key)}, but I can't search it.")
    query = " ".join(query.split())[:200]
    # Maps and Spotify take the text in the path, everything else in a query string.
    encoded = quote(query, safe="") if "{q}" in template.split("?")[0] else quote_plus(query)
    _open(template.format(q=encoded))
    _opened(key)
    return Result(True, f"Searching {_name(key)} for {query}.")


def _keys(action: str, *args: str) -> str:
    apps = ", ".join(f'"{a}"' for a in config.TYPE_APPS)
    try:
        result = subprocess.run(["osascript", "-e", _TYPE % (apps, action), *args],
                                capture_output=True, text=True, timeout=15)
    except (OSError, subprocess.SubprocessError):
        return "failed"
    if any(code in result.stderr for code in ("-1719", "-25211", "assistive access", "-1743")):
        return "permission"
    return result.stdout.strip() or "failed"


def answer(outcome: str, done: str, elsewhere: str = "type anything") -> Result:
    if outcome == "done":
        return Result(True, done)
    if outcome == "elsewhere":
        return Result(False, f"Chrome isn't the front window, so I didn't {elsewhere}.")
    if outcome == "permission":
        return Result(False, "I need Accessibility permission to type. Allow it in System Settings.")
    return Result(False, "I couldn't type that.")


_FOCUSED_ROLE = '''tell application "System Events" to tell (first application process whose frontmost is true)
    try
        return value of attribute "AXRole" of (value of attribute "AXFocusedUIElement")
    end try
end tell
return ""'''
_EDITABLE = {"AXTextField", "AXTextArea", "AXComboBox", "AXSearchField"}
# When the focused box can't be read (Chrome may not expose it), Jarvis trusts the cursor it
# placed itself this recently, so "/" never lands inside a box it just typed into.
PLACED_SECONDS = 120.0
_placed_at = float("-inf")


def _placed() -> None:
    global _placed_at
    _placed_at = time.monotonic()


def _focused_role() -> str:
    try:
        return subprocess.run(["osascript", "-e", _FOCUSED_ROLE], capture_output=True, text=True,
                              timeout=5).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def ready_to_type() -> str:
    """"search" after putting the cursor in the site's search box because it was in no text box,
    else "cursor": typing goes where the cursor is. Other sites are left alone, since a page may
    take typing without a text box (a shortcut-free editor, a game)."""
    role = _focused_role()
    if role in _EDITABLE or _host(_front_url()) not in _SLASH_SEARCH:
        return "cursor"
    if not role and time.monotonic() - _placed_at < PLACED_SECONDS:
        return "cursor"
    if _keys('keystroke "/"') != "done":
        return "cursor"
    _placed()
    time.sleep(0.2)
    return "search"


def type_text(text: str) -> Result:
    text = " ".join(text.split())
    if len(text) > config.MAX_TYPED_CHARS:
        return Result(False, "That's too long to type.")
    where = ready_to_type()
    outcome = _keys("keystroke (item 1 of argv)", text)
    if outcome == "done":
        _placed()
    return answer(outcome,
                  "Typed it in the search box." if where == "search" else "Typed it.")


def replace_tail(delete: int, text: str) -> str:
    """Backspace over the last `delete` characters typed, then type `text`; the outcome word."""
    outcome = _keys("repeat (item 1 of argv as integer) times\n key code 51\n end repeat\n"
                    " if (item 2 of argv) is not \"\" then keystroke (item 2 of argv)",
                    str(max(0, int(delete))), text)
    if outcome == "done":
        _placed()
    return outcome


# Sites where "/" puts the cursor in their own search box.
_SLASH_SEARCH = {"youtube.com", "github.com", "music.youtube.com", "developer.mozilla.org"}


def _host(url: str) -> str:
    try:
        return (urlsplit(url).hostname or "").removeprefix("www.").removeprefix("m.")
    except ValueError:
        return ""


def focus_search() -> Result:
    """The cursor into the page's search box, or Chrome's address bar where a site has no
    shortcut for it; typing there and pressing Enter searches Google."""
    if _host(_front_url()) in _SLASH_SEARCH:
        outcome, done = _keys('keystroke "/"'), "In the search box."
    else:
        outcome, done = _keys('keystroke "l" using command down'), "In the address bar."
    if outcome == "done":
        _placed()
    return answer(outcome, done, "press anything")


def press_enter() -> Result:
    return answer(_keys("key code 36"), "Done.")


# Playing and moving through videos, reels and pages, by the keys each site listens to.

_VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")
_FILLER = re.compile(r"^(?:(?:a|an|some|the|me|my)\s+)*(?:songs?|music|videos?|tracks?|tunes?)?\s*"
                     r"(?:for me)?[\s,]*(?:(?:by|of|from)\s+)?", re.IGNORECASE)

_FRONT_URL = '''tell application "System Events" to set frontApp to name of first application process whose frontmost is true
if frontApp is "Google Chrome" then
    tell application "Google Chrome" to return URL of active tab of front window
else if frontApp is "Safari" then
    tell application "Safari" to return URL of current tab of front window
end if
return ""'''


def play(spoken: str) -> Result:
    """The first YouTube video for the words, playing; the results page if none can be picked."""
    query = " ".join(_FILLER.sub("", " ".join(spoken.split())).split())[:200]
    if not query:
        return Result(False, "Which song or video should I play?")
    try:
        found = gateway_client.post("/youtube-first", 30.0, json={"query": query}).json()
        video, title = found["id"], str(found.get("title") or query)
    except (gateway_client.GatewayError, ValueError, KeyError, TypeError):
        result = search("youtube", query)
        return Result(result.ok, f"I couldn't pick one video, so here are the YouTube results for {query}.")
    if not isinstance(video, str) or not _VIDEO_ID.fullmatch(video):
        return search("youtube", query)
    _open(f"https://www.youtube.com/watch?v={video}")
    media_started.set()
    return Result(True, f"Playing {' '.join(title.split())[:80]}.")


def _front_url() -> str:
    try:
        return subprocess.run(["osascript", "-e", _FRONT_URL], capture_output=True, text=True,
                              timeout=5).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def _youtube_search(url: str) -> str:
    """The words of a YouTube results page, else ""."""
    try:
        parts = urlsplit(url)
    except ValueError:
        return ""
    if _host(url) != "youtube.com" or parts.path != "/results":
        return ""
    return " ".join(parse_qs(parts.query).get("search_query", [""])[0].split())


def page_kind(url: str) -> str:
    """reels, shorts, video (a YouTube watch page) or page."""
    try:
        parts = urlsplit(url)
    except ValueError:
        return "page"
    host, path = (parts.hostname or "").removeprefix("www.").removeprefix("m."), parts.path
    if host == "instagram.com" and (path.startswith("/reels") or path.startswith("/reel/")):
        return "reels"
    if host == "youtube.com" and path.startswith("/shorts"):
        return "shorts"
    if host == "youtube.com" and path == "/watch":
        return "video"
    return "page"


_pointer = None


def pointer():
    global _pointer
    if _pointer is None:
        from jarvis.tools.pointer import Pointer
        _pointer = Pointer()
    return _pointer


# A reel or short is a screen tall; a page moves by most of a screen, as a person flicks it.
CLIP_SCROLL = 0.9
PAGE_SCROLL = 0.75
_ELSEWHERE = Result(False, "Chrome isn't the front window, so I didn't press anything.")


def _flick(kind: str, down: bool, done: str) -> Result:
    window = pointer().front_window()
    if window is None:
        return _ELSEWHERE
    share = CLIP_SCROLL if kind in ("reels", "shorts") else PAGE_SCROLL
    pixels = int(window.height * share) * (1 if down else -1)
    return Result(True, done) if pointer().scroll(window, pixels) else _ELSEWHERE


def _key(action: str, done: str) -> Result:
    return answer(_keys(action), done, "press anything")


def next_item() -> Result:
    kind = page_kind(_front_url())
    if kind == "video":
        return _key('keystroke "n" using shift down', "Next video.")
    return _flick(kind, True, "Next." if kind in ("reels", "shorts") else "Scrolled down.")


def previous_item() -> Result:
    kind = page_kind(_front_url())
    if kind == "video":
        return _key('keystroke "[" using command down', "Going back.")
    return _flick(kind, False, "Back one." if kind in ("reels", "shorts") else "Scrolled up.")


def scroll(direction: str) -> Result:
    direction = str(direction).lower().strip()
    if direction not in ("up", "down"):
        return Result(False, "I can scroll up or down.")
    kind = page_kind(_front_url())
    return _flick(kind, direction == "down", "Scrolled down." if direction == "down" else "Scrolled up.")


def pause() -> Result:
    """Play or pause: YouTube's own key there, a click on the reel on Instagram, the space bar
    elsewhere."""
    url = _front_url()
    kind = page_kind(url)
    if kind in ("video", "shorts"):
        return _key('keystroke "k"', "Okay.")
    searched = _youtube_search(url)
    if searched:
        # "Play it" on YouTube's results: nothing plays there yet, so play the top result.
        return play(searched)
    if kind == "reels":
        window = pointer().front_window()
        if window is None:
            return _ELSEWHERE
        return Result(True, "Okay.") if pointer().click(window, window.centre) else _ELSEWHERE
    return _key("key code 49", "Okay.")
