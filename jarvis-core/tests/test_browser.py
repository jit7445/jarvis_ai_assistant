"""Opening and searching sites, and typing into the browser, without a real browser."""
import shutil
import subprocess

import pytest

from jarvis.core.intent import Intent
from jarvis.core.router import route
from jarvis.tools import browser
from jarvis.tools.executor import execute


@pytest.fixture
def runs(monkeypatch):
    seen = []

    def fake_run(argv, **kwargs):
        seen.append(argv)
        assert kwargs.get("shell") is not True
        out = "done" if argv[0] == "osascript" else ""
        return subprocess.CompletedProcess(argv, 0, stdout=out, stderr="")
    monkeypatch.setattr(browser.subprocess, "run", fake_run)
    return seen


@pytest.mark.parametrize("said, tool, args", [
    ("search lofi music on YouTube", "browser.search", {"site": "YouTube", "query": "lofi music"}),
    ("Jarvis, open YouTube and search cats", "browser.search", {"site": "YouTube", "query": "cats"}),
    ("play arijit singh songs on youtube in chrome", "browser.play", {"query": "arijit singh songs"}),
    ("search google for weather in delhi", "browser.search", {"site": "google", "query": "weather in delhi"}),
    ("open YouTube in Chrome", "browser.open_site", {"site": "YouTube"}),
    ("go to gmail", "browser.open_site", {"site": "gmail"}),
    ("type hello world", "browser.type", {"text": "hello world"}),
    ("type machine learning in chrome", "browser.type", {"text": "machine learning"}),
    ("press enter", "browser.enter", {}),
])
def test_routes(said, tool, args):
    intent = route(said)
    assert intent is not None and intent.tool == tool and intent.args == args


@pytest.mark.parametrize("said, tool", [("open google chrome", "app.open"), ("open safari", "app.open"),
                                        ("look up black holes", "web.research")])
def test_older_commands_keep_their_meaning(said, tool):
    assert route(said).tool == tool


def test_search_builds_an_encoded_url_and_opens_chrome(runs):
    result = execute(Intent("browser.search", {"site": "YouTube", "query": "lofi & chill?"}))
    assert result.ok and result.message == "Searching YouTube for lofi & chill?."
    assert runs == [["open", "-a", "Google Chrome",
                     "https://www.youtube.com/results?search_query=lofi+%26+chill%3F"]]


def test_maps_search_goes_in_the_path(runs):
    execute(Intent("browser.search", {"site": "google maps", "query": "pizza near me"}))
    assert runs[0][-1] == "https://www.google.com/maps/search/pizza%20near%20me"


@pytest.mark.parametrize("site", ["evil.example", "javascript:alert(1)", "file:///etc/passwd", "terminal"])
def test_only_listed_sites_open(runs, site):
    assert not execute(Intent("browser.open_site", {"site": site})).ok
    assert not execute(Intent("browser.search", {"site": site, "query": "x"})).ok
    assert runs == []


def test_typing_passes_text_as_an_argument_and_checks_the_front_app(runs):
    text = 'say "hi" & end tell'
    assert execute(Intent("browser.type", {"text": text})).ok
    argv = runs[-1]
    assert argv[0] == "osascript" and argv[-1] == text
    script = argv[2]
    assert '"Google Chrome", "Safari"' in script and "frontmost" in script and text not in script
    assert "key code 36" not in script


def test_typing_refuses_when_chrome_is_not_in_front(monkeypatch):
    monkeypatch.setattr(browser.subprocess, "run",
                        lambda argv, **k: subprocess.CompletedProcess(argv, 0, stdout="elsewhere", stderr=""))
    result = execute(Intent("browser.type", {"text": "hello"}))
    assert not result.ok and "front window" in result.message


def test_typing_has_a_length_limit(runs):
    assert not execute(Intent("browser.type", {"text": "a" * 600})).ok
    assert runs == []


@pytest.mark.parametrize("role, url, first, said", [
    ("AXWebArea", "https://www.youtube.com/", 'keystroke "/"', "Typed it in the search box."),
    ("AXTextField", "https://www.youtube.com/", None, "Typed it."),
    ("AXWebArea", "https://docs.google.com/x", None, "Typed it."),
])
def test_typing_finds_the_search_box_when_no_text_box_has_the_cursor(monkeypatch, role, url, first, said):
    pressed = []
    monkeypatch.setattr(browser, "_focused_role", lambda: role)
    monkeypatch.setattr(browser, "_front_url", lambda: url)
    monkeypatch.setattr(browser.time, "sleep", lambda s: None)
    monkeypatch.setattr(browser, "_placed_at", float("-inf"))
    monkeypatch.setattr(browser, "_keys", lambda action, *a: pressed.append(action) or "done")
    result = browser.type_text("kala chashma")
    assert result.message == said
    assert pressed == ([first] if first else []) + ["keystroke (item 1 of argv)"]


def test_an_unreadable_cursor_jarvis_just_placed_is_trusted(monkeypatch):
    pressed = []
    monkeypatch.setattr(browser, "_focused_role", lambda: "")
    monkeypatch.setattr(browser, "_front_url", lambda: "https://www.youtube.com/")
    monkeypatch.setattr(browser.time, "sleep", lambda s: None)
    monkeypatch.setattr(browser, "_placed_at", float("-inf"))
    monkeypatch.setattr(browser, "_keys", lambda action, *a: pressed.append(action) or "done")
    browser.type_text("kala")
    browser.type_text("chashma")
    assert pressed == ['keystroke "/"', "keystroke (item 1 of argv)", "keystroke (item 1 of argv)"]


def test_enter_is_a_separate_request(runs):
    assert execute(Intent("browser.enter", {})).ok
    assert "key code 36" in runs[0][2]


@pytest.mark.skipif(not shutil.which("osascript"), reason="macOS only")
def test_the_front_app_check_really_runs():
    """The real script, with an app list that never matches, so nothing is ever typed."""
    script = browser._TYPE % ('"No Such App"', 'return "typed"')
    result = subprocess.run(["osascript", "-e", script], capture_output=True, text=True, timeout=15)
    assert result.stdout.strip() == "elsewhere", result.stderr


def test_only_pages_that_play_by_themselves_mark_media(runs):
    browser.media_started.clear()
    for site in ("github", "youtube", "spotify"):
        execute(Intent("browser.open_site", {"site": site}))
    execute(Intent("browser.search", {"site": "YouTube", "query": "lofi"}))
    assert not browser.media_started.is_set()
    execute(Intent("browser.open_site", {"site": "reels"}))
    assert browser.media_started.is_set()
    browser.media_started.clear()
