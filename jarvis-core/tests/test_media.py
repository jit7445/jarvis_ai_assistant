"""Playing videos and moving through reels, shorts and pages, without a browser or network."""
import subprocess

import pytest

from jarvis import gateway_client
from jarvis.tools import browser
from jarvis.tools.pointer import Window


@pytest.fixture
def runs(monkeypatch):
    seen = []

    def fake_run(argv, **kwargs):
        seen.append(argv)
        return subprocess.CompletedProcess(argv, 0, stdout="done" if argv[0] == "osascript" else "",
                                           stderr="")
    monkeypatch.setattr(browser.subprocess, "run", fake_run)
    browser.media_started.clear()
    yield seen
    browser.media_started.clear()


def at(monkeypatch, url):
    monkeypatch.setattr(browser, "_front_url", lambda: url)


@pytest.mark.parametrize("url, kind", [
    ("https://www.instagram.com/reels/C1abc/", "reels"), ("https://www.instagram.com/reel/C1abc/", "reels"),
    ("https://www.youtube.com/shorts/abcdefghijk", "shorts"),
    ("https://m.youtube.com/watch?v=abcdefghijk", "video"),
    ("https://www.instagram.com/", "page"), ("https://evil.com/www.instagram.com/reels/", "page"),
    ("", "page"), ("not a url", "page"),
])
def test_page_kind(url, kind):
    assert browser.page_kind(url) == kind


class FakePointer:
    def __init__(self, window=Window("Google Chrome", 0, 0, 1000, 800), works=True):
        self.window, self.works, self.done = window, works, []

    def front_window(self):
        return self.window

    def scroll(self, window, pixels):
        self.done.append(("scroll", pixels))
        return self.works

    def click(self, window, at):
        self.done.append(("click", at))
        return self.works


@pytest.fixture
def hand(monkeypatch):
    fake = FakePointer()
    monkeypatch.setattr(browser, "_pointer", fake)
    return fake


@pytest.mark.parametrize("url, action, gesture", [
    ("https://www.instagram.com/reels/x/", browser.next_item, ("scroll", 720)),
    ("https://www.instagram.com/reels/x/", browser.previous_item, ("scroll", -720)),
    ("https://www.youtube.com/shorts/abcdefghijk", browser.next_item, ("scroll", 720)),
    ("https://github.com", browser.next_item, ("scroll", 600)),
    ("https://github.com", browser.previous_item, ("scroll", -600)),
    ("https://www.instagram.com/reels/x/", browser.pause, ("click", (500.0, 400.0))),
])
def test_reels_and_pages_move_with_the_pointer(runs, hand, monkeypatch, url, action, gesture):
    at(monkeypatch, url)
    assert action().ok
    assert hand.done == [gesture]


@pytest.mark.parametrize("url, action, key", [
    ("https://www.youtube.com/watch?v=abcdefghijk", browser.next_item, 'keystroke "n" using shift down'),
    ("https://www.youtube.com/watch?v=abcdefghijk", browser.pause, 'keystroke "k"'),
    ("https://www.youtube.com/shorts/abcdefghijk", browser.pause, 'keystroke "k"'),
    ("https://github.com", browser.pause, "key code 49"),
])
def test_youtube_keeps_its_own_keys(runs, hand, monkeypatch, url, action, key):
    at(monkeypatch, url)
    assert action().ok and hand.done == []
    assert key in runs[-1][2] and "does not contain frontApp" in runs[-1][2]


def test_scroll_direction(runs, hand, monkeypatch):
    at(monkeypatch, "https://github.com")
    assert browser.scroll("up").ok and hand.done == [("scroll", -600)]
    assert not browser.scroll("sideways").ok


@pytest.mark.parametrize("fake", [FakePointer(window=None), FakePointer(works=False)])
def test_nothing_moves_when_chrome_is_not_in_front(runs, monkeypatch, fake):
    monkeypatch.setattr(browser, "_pointer", fake)
    at(monkeypatch, "https://www.instagram.com/reels/x/")
    for action in (browser.next_item, browser.pause):
        result = action()
        assert not result.ok and "didn't press anything" in result.message


def test_keys_go_nowhere_when_chrome_is_not_in_front(monkeypatch):
    at(monkeypatch, "https://github.com")
    monkeypatch.setattr(browser, "_keys", lambda action, *a: "elsewhere")
    result = browser.pause()
    assert not result.ok and "didn't press anything" in result.message


class Reply:
    def __init__(self, body):
        self.body = body

    def json(self):
        return self.body


def test_play_opens_the_first_video(runs, monkeypatch):
    asked = []
    monkeypatch.setattr(gateway_client, "post", lambda path, timeout, json: asked.append((path, json))
                        or Reply({"id": "dQw4w9WgXcQ", "title": "Never Gonna Give You Up"}))
    result = browser.play("song for me, rick astley")
    assert result.ok and result.message == "Playing Never Gonna Give You Up."
    assert asked == [("/youtube-first", {"query": "rick astley"})]
    assert runs[-1][-1] == "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    assert browser.media_started.is_set()


@pytest.mark.parametrize("vague", ["song for me", "a song", "some music", "play"])
def test_play_with_no_title_asks_which(runs, monkeypatch, vague):
    monkeypatch.setattr(gateway_client, "post", lambda *a, **k: pytest.fail("searched for nothing"))
    result = browser.play(vague if vague != "play" else "")
    assert not result.ok and result.message == "Which song or video should I play?"
    assert not browser.media_started.is_set()


@pytest.mark.parametrize("reply", [Reply({"id": "../../evil"}), Reply({}), Reply(None)])
def test_play_never_opens_an_odd_id(runs, monkeypatch, reply):
    monkeypatch.setattr(gateway_client, "post", lambda *a, **k: reply)
    browser.play("lofi")
    assert runs[-1][-1].startswith("https://www.youtube.com/results?search_query=lofi")


def test_play_without_the_gateway_shows_the_results(runs, monkeypatch):
    def down(*a, **k):
        raise gateway_client.GatewayError("offline")
    monkeypatch.setattr(gateway_client, "post", down)
    result = browser.play("lofi beats")
    assert "results" in result.message
    assert runs[-1][-1] == "https://www.youtube.com/results?search_query=lofi+beats"


def test_opening_reels_counts_as_playing(runs):
    assert browser.open_site("instagram reels").message == "Opening Instagram Reels."
    assert runs[-1][-1] == "https://www.instagram.com/reels/"
    assert browser.media_started.is_set()


@pytest.mark.parametrize("said", ["Start typing in search bar.", "type in the search box",
                                  "okay, start typing into search"])
def test_typing_in_the_search_bar_clicks_it_then_types(said):
    from jarvis.core import assistant
    assert [i.tool for i in assistant.rules(said)] == ["browser.focus_search", "dictation.start"]


@pytest.mark.parametrize("url, keys", [("https://www.youtube.com/", 'keystroke "/"'),
                                       ("https://github.com/x", 'keystroke "/"'),
                                       ("https://example.com", 'keystroke "l" using command down'),
                                       ("", 'keystroke "l" using command down')])
def test_focus_search_uses_the_site_shortcut(monkeypatch, url, keys):
    pressed = []
    monkeypatch.setattr(browser, "_front_url", lambda: url)
    monkeypatch.setattr(browser, "_keys", lambda action, *a: pressed.append(action) or "done")
    assert browser.focus_search().ok and pressed == [keys]


def test_click_the_search_bar_routes():
    from jarvis.core.router import route
    assert route("click on the search bar").tool == "browser.focus_search"
    assert route("Okay, now open youtube").tool == "browser.open_site"


def test_play_it_on_youtube_results_plays_the_top_result(monkeypatch):
    played = []
    monkeypatch.setattr(browser, "_front_url",
                        lambda: "https://www.youtube.com/results?search_query=english+song")
    monkeypatch.setattr(browser, "play", lambda query: played.append(query) or browser.Result(True, "Playing."))
    assert browser.pause().message == "Playing."
    assert played == ["english song"]


def test_play_the_tune_resumes():
    from jarvis.core.router import route
    assert route("Now play the tune.").tool == "browser.pause"


@pytest.mark.parametrize("heard, noise", [("все", True), ("是...是...", True), ("Pause.", False),
                                          ("गाना चलाओ", False)])
def test_other_scripts_are_noise(heard, noise):
    from jarvis.speech.stt import is_noise
    assert is_noise(heard) is noise
