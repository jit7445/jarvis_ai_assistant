"""Live typing: the trigger, the engines, the typist and a session, without a microphone,
a browser or the network."""
import io
import json
import subprocess
import time

import numpy as np
import pytest

from jarvis import config, dictation, gateway_client
from jarvis.core.intent import Intent
from jarvis.core.router import route
from jarvis.dictation import engines
from jarvis.dictation.engines import AppleEngine, Engine, EngineError, GeminiEngine, WhisperEngine
from jarvis.dictation.session import Session
from jarvis.dictation.typist import Typist
from jarvis.tools import browser
from jarvis.tools.executor import execute


@pytest.fixture(autouse=True)
def no_leftover_request():
    dictation.take()
    yield
    dictation.take()


@pytest.mark.parametrize("said", ["start typing", "Jarvis, start dictation", "type what I say",
                                  "type whatever I say in chrome", "dictate", "start live typing",
                                  "write down everything I say", "And start typing.", "then start typing"])
def test_routes_to_live_typing(said):
    assert route(said) == Intent("dictation.start", {})


def test_a_command_then_start_typing_does_both(monkeypatch):
    from jarvis.core import assistant
    from jarvis.core.assistant import Hooks
    from jarvis.core.result import Result
    ran, spoken = [], []
    monkeypatch.setattr(assistant, "execute", lambda intent: ran.append(intent) or (
        execute(intent) if intent.tool == "dictation.start" else Result(True, "Opened.")))
    hooks = Hooks(show=lambda s, t: None, speak=spoken.append, transcribe=lambda a: "",
                  listen=lambda s: None, preview_seconds=0)
    assistant.handle_text("open github and start typing for me", hooks)
    assert [i.tool for i in ran] == ["browser.open_site", "dictation.start"]
    assert dictation.pending()


def test_typing_in_media_mode_needs_no_name():
    from jarvis import app
    assert "dictation.start" in app.MEDIA_TOOLS


def test_typing_given_words_still_types_them():
    assert route("type hello world").tool == "browser.type"


def test_the_action_asks_the_app_to_start_typing():
    result = execute(Intent("dictation.start", {}))
    assert result.ok and "stop typing" in result.message
    assert dictation.take() and not dictation.take()


def test_chosen_engine_comes_from_the_gateway(monkeypatch):
    class Reply:
        def json(self):
            return {"engine": "apple"}
    monkeypatch.setattr(gateway_client, "get", lambda path, timeout: Reply())
    assert dictation.chosen_engine() == "apple"


@pytest.mark.parametrize("reply", [{"engine": "siri"}, {}, None])
def test_unknown_or_missing_engine_falls_back_to_whisper(monkeypatch, reply):
    class Reply:
        def json(self):
            return reply
    monkeypatch.setattr(gateway_client, "get", lambda path, timeout: Reply())
    assert dictation.chosen_engine() == "whisper"


def test_gateway_down_falls_back_to_whisper(monkeypatch):
    def down(path, timeout):
        raise gateway_client.GatewayError("offline")
    monkeypatch.setattr(gateway_client, "get", down)
    assert dictation.chosen_engine() == "whisper"


# The typist

def test_typist_only_retypes_what_changed():
    calls = []
    typist = Typist(keys=lambda delete, add: calls.append((delete, add)) or "done")
    typist.show("hello wor")
    typist.show("hello world")
    typist.show("hello word")
    typist.show("hello word")
    assert calls == [(0, "hello wor"), (0, "ld"), (2, "d")]
    assert typist.typed == "hello word"


def test_typist_keeps_its_place_when_typing_fails():
    typist = Typist(keys=lambda delete, add: "elsewhere")
    assert typist.show("hello") == "elsewhere"
    assert typist.typed == ""


def test_typist_stops_at_the_length_limit():
    typist = Typist(keys=lambda delete, add: "done", max_chars=5)
    typist.show("hello world")
    assert typist.typed == "hello"


def test_replace_tail_passes_text_as_an_argument(monkeypatch):
    seen = []

    def fake_run(argv, **kwargs):
        seen.append(argv)
        return subprocess.CompletedProcess(argv, 0, stdout="done", stderr="")
    monkeypatch.setattr(browser.subprocess, "run", fake_run)
    assert browser.replace_tail(3, 'say "hi"') == "done"
    argv = seen[0]
    assert argv[0] == "osascript" and argv[-2:] == ["3", 'say "hi"']
    assert "key code 51" in argv[2] and "does not contain frontApp" in argv[2]


# A session

class Scripted(Engine):
    """Hands out events on a fake clock: (time, kind, text)."""
    name = "scripted"

    def __init__(self, script, clock):
        super().__init__()
        self.script, self.clock = list(script), clock
        self.started = self.stopped = False

    def start(self):
        self.started = True

    def stop(self):
        self.stopped = True


class Clock:
    def __init__(self):
        self.now = 0.0

    def __call__(self):
        return self.now


def run(script, **options):
    clock = Clock()
    engine = Scripted(script, clock)
    typed = []
    typist = Typist(keys=lambda delete, add: typed.append((delete, add)) or "done")
    shown = []

    def next_event(timeout):
        clock.now += timeout
        while engine.script and engine.script[0][0] <= clock.now:
            _, kind, text = engine.script.pop(0)
            engine.events.put((kind, text))
        try:
            return engine.events.get_nowait()
        except Exception:
            return None, ""
    session = Session(engine, typist, show=shown.append, clock=clock, interval=0.0, **options)
    session._next = next_event
    return session.run(), typist, engine, shown


def test_session_types_as_words_arrive_and_stops_on_the_stop_words():
    result, typist, engine, _ = run([
        (0, "ready", ""), (0.5, "partial", "Hello"), (1.0, "partial", "Hello world"),
        (1.5, "final", "Hello world."), (2.0, "partial", "How are"), (2.5, "final", "How are you?"),
        (3.0, "partial", "Stop typing"),
    ])
    assert result.ok and result.message == "Stopped typing."
    assert typist.typed == "Hello world. How are you?"
    assert engine.started and engine.stopped


@pytest.mark.parametrize("said", ["Jarvis, stop typing.", "stop dictation", "Stop Jarvis",
                                  "end typing now", "okay jarvis finish dictating"])
def test_stop_words_are_never_typed(said):
    result, typist, _, _ = run([(0, "ready", ""), (0.5, "final", "Buy milk"),
                                (1.0, "final", f"and bread. {said}")])
    assert result.ok and typist.typed == "Buy milk and bread."


def test_stop_without_a_space_in_a_word_is_dictated():
    _, typist, _, _ = run([(0, "ready", ""), (0.5, "final", "the bus stops typically at nine"),
                           (1.0, "final", "stop typing")])
    assert typist.typed == "the bus stops typically at nine"


def test_session_ends_after_a_quiet_spell():
    result, typist, _, _ = run([(0, "ready", ""), (0.5, "final", "One line.")], silence_seconds=5)
    assert result.ok and "didn't hear anything" in result.message
    assert typist.typed == "One line."


def test_words_arriving_while_stopping_are_still_typed():
    clock = Clock()
    engine = Scripted([], clock)
    engine.stop = lambda: engine.events.put(("final", "the last words"))
    engine.events.put(("ready", ""))
    typist = Typist(keys=lambda delete, add: "done")
    session = Session(engine, typist, clock=clock, silence_seconds=0.2, interval=0.0)
    real_next = session._next

    def ticking(timeout):
        clock.now += timeout
        return real_next(0)
    session._next = ticking
    session.run()
    assert typist.typed == "the last words"


def test_engine_errors_are_explained():
    result, _, engine, _ = run([(0, "error", "denied")])
    assert not result.ok and "System Settings" in result.message and engine.stopped


def test_engine_that_cannot_start_says_why():
    class Broken(Scripted):
        def start(self):
            raise EngineError("Not installed.")
    clock = Clock()
    result = Session(Broken([], clock), Typist(keys=lambda d, a: "done"), clock=clock).run()
    assert not result.ok and result.message == "Not installed."


def test_typing_stops_when_chrome_is_not_in_front():
    clock = Clock()
    engine = Scripted([], clock)
    for event in [("ready", ""), ("final", "secret words")]:
        engine.events.put(event)
    session = Session(engine, Typist(keys=lambda d, a: "elsewhere"), clock=clock, interval=0.0,
                      silence_seconds=0.0)
    result = session.run()
    assert not result.ok and "front window" in result.message


def test_apple_permission_hint_while_waiting():
    clock = Clock()

    class Apple(Scripted):
        name = "apple"
    engine = Apple([], clock)
    shown = []
    session = Session(engine, Typist(keys=lambda d, a: "done"), show=shown.append, clock=clock)

    def next_event(timeout):
        clock.now += 1.0
        if clock.now >= 5:
            return "ready", ""
        return None, ""
    session._next = next_event
    session._wait_ready()
    assert any("Speech Recognition" in text for text in shown)


# Engines

def _event_lines(*events):
    return [json.dumps({k: v}).encode() + b"\n" for k, v in events]


def test_engine_messages_are_parsed_strictly():
    assert engines._event('{"partial": "hi"}') == ("partial", "hi")
    assert engines._event('{"final": "hi"}') == ("final", "hi")
    for bad in ["not json", "[]", '{"partial": "a", "final": "b"}', '{"run": "rm"}']:
        assert engines._event(bad) is None


def test_apple_engine_needs_the_helper(tmp_path):
    with pytest.raises(EngineError, match="build.sh"):
        AppleEngine(helper=tmp_path / "missing").start()


def test_apple_engine_streams_audio_to_the_helper_and_reads_its_events(tmp_path):
    helper = tmp_path / "jarvis-dictate"
    helper.write_text("")
    sent = io.BytesIO()
    sent.close = lambda: None

    class Process:
        stdin = sent
        stdout = iter(_event_lines(("ready", ""), ("partial", "hel"), ("final", "Hello.")))

        def wait(self, timeout):
            return 0
    started = []
    engine = AppleEngine(helper=helper, popen=lambda argv, **kw: started.append(argv) or Process())
    engine.start()
    engine.feed(np.array([1, -2], dtype=np.int16))
    engine.stop()
    assert started == [[str(helper)]]
    assert sent.getvalue() == np.array([1, -2], dtype=np.int16).tobytes()
    events = []
    while not engine.events.empty():
        events.append(engine.events.get())
    assert events == [("ready", ""), ("partial", "hel"), ("final", "Hello."), ("closed", "")]


def test_gemini_engine_talks_to_the_local_gateway_with_the_token(monkeypatch):
    monkeypatch.setenv(config.TOKEN_ENV, "secret")
    opened = {}

    class Socket:
        def __init__(self):
            self.sent = []

        def __iter__(self):
            return iter(['{"ready": ""}', '{"final": "Hi there."}', b"binary is ignored"])

        def send(self, data):
            self.sent.append(data)

        def close(self):
            pass
    socket = Socket()

    def connect(url, **options):
        opened.update(url=url, **options)
        return socket
    engine = GeminiEngine(connect=connect)
    engine.start()
    engine.feed(np.array([5], dtype=np.int16))
    engine.stop()
    assert opened["url"] == f"ws://127.0.0.1:{config.GATEWAY_PORT}/dictation-stream"
    assert opened["additional_headers"] == {config.TOKEN_HEADER: "secret"}
    assert socket.sent == [np.array([5], dtype=np.int16).tobytes(), '{"end": true}']
    events = [engine.events.get() for _ in range(3)]
    assert events == [("ready", ""), ("final", "Hi there."), ("closed", "")]


def test_gemini_engine_without_the_gateway(monkeypatch):
    monkeypatch.delenv(config.TOKEN_ENV, raising=False)
    with pytest.raises(EngineError, match="gateway"):
        GeminiEngine(connect=lambda *a, **k: None).start()


def _blocks(level, count):
    block = (np.sin(np.arange(1600) / 3) * level).astype(np.int16)
    return [block] * count


def _feed_live(engine, blocks):
    """As a microphone does: the next block only after the engine has caught up."""
    for block in blocks:
        engine.feed(block)
        while not engine._blocks.empty():
            time.sleep(0.001)


def test_whisper_engine_sends_partials_then_a_final_at_the_pause():
    heard = []

    def transcribe(audio):
        heard.append(audio.size)
        return f"words {len(heard)}"
    engine = WhisperEngine(transcribe=transcribe)
    engine.start()
    _feed_live(engine, _blocks(50, 12) + _blocks(8000, 20) + _blocks(50, 12))
    engine.stop()
    events = []
    while not engine.events.empty():
        events.append(engine.events.get())
    kinds = [kind for kind, _ in events]
    assert kinds[0] == "ready" and "partial" in kinds and kinds[-1] == "final"
    assert heard[-1] > max(heard[:-1])


def test_whisper_engine_drops_whisper_noise():
    engine = WhisperEngine(transcribe=lambda audio: "Thank you.")
    engine.start()
    for block in _blocks(50, 12) + _blocks(8000, 20) + _blocks(50, 12):
        engine.feed(block)
    engine.stop()
    assert [engine.events.get()] == [("ready", "")] and engine.events.empty()


def test_whisper_engine_keeps_a_phrase_cut_short_by_stopping():
    engine = WhisperEngine(transcribe=lambda audio: "half a sentence")
    engine.start()
    for block in _blocks(50, 12) + _blocks(8000, 6):
        engine.feed(block)
    engine.stop()
    events = []
    while not engine.events.empty():
        events.append(engine.events.get())
    assert events[-1] == ("final", "half a sentence")


def test_whisper_model_choice(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "WHISPER_MODELS", tmp_path)
    assert config._whisper_model({}).name == "ggml-base.en.bin"
    (tmp_path / "ggml-small.en.bin").write_bytes(b"")
    assert config._whisper_model({}).name == "ggml-small.en.bin"
    assert config._whisper_model({"JARVIS_WHISPER_MODEL": "base.en"}).name == "ggml-base.en.bin"
    assert config._whisper_model({"JARVIS_WHISPER_MODEL": "ggml-medium.en.bin"}).name == "ggml-medium.en.bin"


@pytest.mark.parametrize("heard", ["Thank you so much.", "Bye bye!", "Thanks for watching!", "[Music]"])
def test_whisper_inventions_are_noise(heard):
    from jarvis.speech import stt
    assert stt.is_noise(heard)


def test_model_engine_sends_phrases_to_the_speech_model_and_keeps_words_when_it_fails(monkeypatch):
    from jarvis.speech import commands, stt
    replies = iter(["Play Honey", None, "Play Honey Singh song."])
    monkeypatch.setattr(commands, "by_model", lambda audio: next(replies, "Play Honey Singh song."))
    monkeypatch.setattr(stt, "transcribe", lambda audio: "whisper words")
    assert dictation.engines.make("model").name == "model"
    engine = engines.ModelEngine()
    assert [engine._transcribe(np.zeros(10, np.int16)) for _ in range(3)] == [
        "Play Honey", "whisper words", "Play Honey Singh song."]
