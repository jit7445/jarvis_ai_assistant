import types
"""The dashboard's mic button, without a microphone or the AppKit run loop."""
import queue
import threading

import numpy as np
import pytest

from jarvis import app
from jarvis.core.assistant import Hooks


class FakeListener:
    def __init__(self):
        self.enabled = True
        self.starts = 0
        self.stops = 0
        self.stream = False

    @property
    def running(self):
        return self.stream

    def start(self, enabled=True):
        self.enabled, self.stream = enabled, True
        self.starts += 1

    def stop(self):
        self.stream = False
        self.stops += 1


def bare(wake: bool) -> app.Jarvis:
    jarvis = app.Jarvis.__new__(app.Jarvis)
    jarvis.listener = FakeListener()
    jarvis.listener.stream = wake
    jarvis.jobs = queue.Queue()
    jarvis.listen_lock = threading.Lock()
    jarvis.busy = jarvis.holding = jarvis.quitting = False
    jarvis.wake = wake
    return jarvis


def test_a_double_click_starts_one_listen_and_one_stream():
    jarvis = bare(wake=False)
    barrier = threading.Barrier(8)
    results = []

    def click():
        barrier.wait()
        results.append(jarvis.listen_now())
    threads = [threading.Thread(target=click) for _ in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert results.count(True) == 1
    assert jarvis.listener.starts == 1
    assert jarvis.jobs.qsize() == 1


def test_overheard_speech_is_paused_and_never_replaces_the_request():
    jarvis = bare(wake=True)
    assert jarvis.listen_now()
    assert jarvis.listener.enabled is False
    assert "listen" in app.OWED and "utterance" not in app.OWED


@pytest.mark.parametrize("wake, stops", [(False, 1), (True, 0)])
def test_no_wake_closes_the_microphone_after_the_command(monkeypatch, wake, stops):
    jarvis = bare(wake)
    jarvis.quit_when_done = False
    jarvis.listener.stream = True

    class Helper:
        @staticmethod
        def callAfter(*a): pass

        @staticmethod
        def callLater(*a): pass

        @staticmethod
        def stopEventLoop(): pass
    monkeypatch.setattr(app, "AppHelper", Helper)
    monkeypatch.setattr(app.time, "sleep", lambda s: None)
    monkeypatch.setattr(app.assistant, "handle", lambda audio, hooks: None)
    jarvis._await_command = lambda: SILENCE
    jarvis._hooks = lambda: Hooks(show=lambda s, t: None, speak=lambda t: None,
                                  transcribe=lambda a: "", listen=lambda s: SILENCE)
    jarvis.quitting = True
    jarvis.jobs.put(("listen", None))
    jarvis._work()
    assert jarvis.listener.stops == stops


SPEECH = (np.sin(np.linspace(0, 2000, 16000)) * 8000).astype(np.int16)
SILENCE = np.zeros(16000, dtype=np.int16)


def conversation(monkeypatch, heard: list[str | None]):
    """A Jarvis whose microphone hears each item in turn (None is silence)."""
    jarvis = bare(wake=True)
    jarvis.quitting = False
    clips = iter(heard)
    said = {}
    handled = []

    def await_command(prompt="Yes?", seconds=0.0, media=False, say=False):
        text = next(clips, None)
        if text is None:
            return SILENCE
        audio = SPEECH.copy()
        said[id(audio)] = text
        return audio

    def handle_text(text, hooks):
        handled.append(text)
        if text.strip(" .").lower() == "stop":
            hooks.end()
    jarvis._await_command = await_command
    jarvis._hooks = lambda: Hooks(show=lambda s, t: None, speak=lambda t: None,
                                  transcribe=lambda a: "", listen=lambda s: SILENCE)
    jarvis._show = lambda s, t: None
    jarvis.log = lambda *a: None
    monkeypatch.setattr(app.time, "sleep", lambda s: None)
    monkeypatch.setattr(app.stt, "transcribe", lambda audio: said[id(audio)])
    monkeypatch.setattr(app.assistant, "handle_text", handle_text)
    return jarvis, handled


def test_follow_ups_need_no_wake_word_until_stop(monkeypatch):
    jarvis, handled = conversation(monkeypatch, ["Open Notes", "Jarvis, open Music", "Stop", "Open Safari"])
    jarvis.converse("Open Safari")
    assert handled == ["Open Safari", "Open Notes", "open Music", "Stop"]
    assert jarvis.in_conversation is False


def test_silence_ends_the_conversation_quietly(monkeypatch):
    jarvis, handled = conversation(monkeypatch, ["What time is it", None, "Open Safari"])
    jarvis.converse("Open Notes")
    assert handled == ["Open Notes", "What time is it"]


def test_music_or_noise_does_not_end_the_conversation(monkeypatch):
    jarvis, handled = conversation(monkeypatch, ["(music)", "Thank you.", "Open Notes", None])
    jarvis.converse("Open Safari")
    assert handled == ["Open Safari", "Open Notes"]


def test_while_media_plays_only_controls_work_without_the_name(monkeypatch):
    from jarvis.tools import browser
    jarvis, handled = conversation(monkeypatch, [
        "la la la, I love you baby", "next", "open notes", "Jarvis, open Notes", "pause the video",
        "Stop", "next"])
    plain = app.assistant.handle_text

    def handle_text(text, hooks):
        plain(text, hooks)
        if text.startswith("play"):
            browser.media_started.set()
    monkeypatch.setattr(app.assistant, "handle_text", handle_text)
    try:
        jarvis.converse("play lofi music on YouTube")
    finally:
        browser.media_started.clear()
    assert handled == ["play lofi music on YouTube", "next", "open Notes", "pause the video", "Stop"]


def test_media_mode_never_ducks_or_chimes(monkeypatch):
    jarvis = bare(wake=True)
    jarvis.log = lambda *a: None
    monkeypatch.setattr(app.AppHelper, "callAfter", lambda *a: None, raising=False)
    monkeypatch.setattr(app.volume, "duck", lambda: pytest.fail("ducked"))
    monkeypatch.setattr(app, "cue_then_listen", lambda: pytest.fail("chimed"))
    jarvis._publish = lambda s, t: None
    jarvis.overlay = types.SimpleNamespace(show=lambda *a: None)
    jarvis.utterances = queue.Queue()
    jarvis.awaiting_command = threading.Event()
    jarvis.utterances.put(SPEECH)
    assert jarvis._await_command("x", 0.1, media=True) is not None


def test_the_startup_greeting_listens_for_an_answer_without_the_name(monkeypatch):
    jarvis, handled = conversation(monkeypatch, ["Can you open YouTube?", "Stop"])
    prompts = []
    listen = jarvis._await_command
    jarvis._await_command = lambda prompt="Yes?", seconds=0.0, media=False, say=False: (
        prompts.append(prompt), listen(prompt, seconds, media))[1]
    monkeypatch.setattr(app.assistant, "handle", lambda audio, hooks: handled.append(app.stt.transcribe(audio)))
    jarvis.converse(None, app.STARTUP_GREETING)
    assert prompts[0] == app.STARTUP_GREETING
    assert handled == ["Can you open YouTube?", "Stop"]


class Ready:
    ready = True


def test_captions_show_the_words_so_far_until_the_command_is_heard(monkeypatch):
    jarvis = bare(wake=True)
    jarvis.listener.heard_so_far = lambda: SPEECH
    shown = []
    jarvis._publish = lambda state, text: shown.append(text)
    jarvis.overlay = types.SimpleNamespace(show=lambda *a: None)
    monkeypatch.setattr(app.AppHelper, "callAfter", lambda f, *a: f(*a))
    monkeypatch.setattr(app.stt, "server", Ready())
    words = iter(["open", "open you", "open you", "open youtube"])
    heard = threading.Event()

    def transcribe(audio):
        text = next(words, None)
        if text is None:
            heard.set()
            return ""
        return text
    monkeypatch.setattr(app.stt, "transcribe", transcribe)
    monkeypatch.setattr(app, "CAPTION_SECONDS", 0.0)
    jarvis._captions("Yes?", heard)
    assert shown == ["open", "open you", "open youtube"]


def test_no_captions_without_the_resident_whisper(monkeypatch):
    jarvis = bare(wake=True)
    jarvis.listener.heard_so_far = lambda: pytest.fail("read the microphone")
    monkeypatch.setattr(app.stt, "server", None)
    jarvis._captions("Yes?", threading.Event())


def test_silence_after_the_startup_hello_is_not_a_failure(monkeypatch):
    jarvis, handled = conversation(monkeypatch, [None])
    monkeypatch.setattr(app.assistant, "handle", lambda audio, hooks: handled.append("handled"))
    jarvis.converse(None, app.STARTUP_GREETING)
    assert handled == []


def test_a_long_scroll_request_reaches_the_model_while_media_plays(monkeypatch):
    from jarvis.tools import browser
    jarvis, handled = conversation(monkeypatch, [
        "On the left side in YouTube, you can scroll down.", "Okay. It's so big.", "Stop"])
    plain = app.assistant.handle_text

    def handle_text(text, hooks):
        plain(text, hooks)
        if text.startswith("play"):
            browser.media_started.set()
    monkeypatch.setattr(app.assistant, "handle_text", handle_text)
    try:
        jarvis.converse("play lofi")
    finally:
        browser.media_started.clear()
    assert handled == ["play lofi", "On the left side in YouTube, you can scroll down.", "Stop"]
