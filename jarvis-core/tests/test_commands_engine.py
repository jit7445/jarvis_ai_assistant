"""The engine that hears commands, chosen on the dashboard, with whisper as the fallback."""
import io

import numpy as np
import pytest

from jarvis import gateway_client
from jarvis.audio import wav
from jarvis.dictation.engines import Engine, EngineError
from jarvis.speech import commands, stt

AUDIO = (np.sin(np.arange(16000) / 3) * 8000).astype(np.int16)


class Reply:
    def __init__(self, body):
        self.body = body

    def json(self):
        return self.body


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    monkeypatch.setattr(commands, "_cache", (-commands.CACHE_SECONDS, "whisper"))
    monkeypatch.setattr(stt, "transcribe", lambda audio: "whisper heard this")


def choose(monkeypatch, engine):
    monkeypatch.setattr(commands, "chosen", lambda: engine)


def test_choice_comes_from_the_gateway_and_is_kept_a_moment(monkeypatch):
    asked = []
    monkeypatch.setattr(gateway_client, "get", lambda path, timeout: asked.append(path) or Reply({"engine": "model"}))
    now = [100.0]
    assert commands.chosen(lambda: now[0]) == "model"
    now[0] += 1
    assert commands.chosen(lambda: now[0]) == "model"
    assert asked == ["/speech-settings"]


@pytest.mark.parametrize("reply", [Reply({"engine": "siri"}), Reply(None), gateway_client.GatewayError("offline")])
def test_anything_odd_means_whisper(monkeypatch, reply):
    def get(path, timeout):
        if isinstance(reply, Exception):
            raise reply
        return reply
    monkeypatch.setattr(gateway_client, "get", get)
    assert commands.chosen(lambda: 0.0) == "whisper"


def test_whisper_engine_never_calls_the_gateway(monkeypatch):
    choose(monkeypatch, "whisper")
    monkeypatch.setattr(gateway_client, "post_audio", lambda *a: pytest.fail("audio left the Mac"))
    assert commands.transcribe(AUDIO) == "whisper heard this"


def test_model_gets_a_wav_of_the_command(monkeypatch):
    choose(monkeypatch, "model")
    sent = {}

    def post_audio(path, timeout, body):
        sent.update(path=path, body=body)
        return Reply({"text": "  Play Honey Singh song.  "})
    monkeypatch.setattr(gateway_client, "post_audio", post_audio)
    assert commands.transcribe(AUDIO) == "Play Honey Singh song."
    rate, audio = wav.read(io.BytesIO(sent["body"]))
    assert sent["path"] == "/transcribe" and rate == 16000 and np.array_equal(audio, AUDIO)


@pytest.mark.parametrize("failure", [gateway_client.GatewayError("busy"), Reply({}), Reply({"text": 5})])
def test_model_failure_falls_back_to_whisper(monkeypatch, failure):
    choose(monkeypatch, "model")
    logged = []

    def post_audio(*a):
        if isinstance(failure, Exception):
            raise failure
        return failure
    monkeypatch.setattr(gateway_client, "post_audio", post_audio)
    assert commands.transcribe(AUDIO, lambda label, text: logged.append(label)) == "whisper heard this"
    assert logged == ["fallback"]


class FakeApple(Engine):
    name = "apple"

    def __init__(self, events=(("ready", ""), ("partial", "play"), ("final", "Play lofi."))):
        super().__init__()
        self.script, self.fed = list(events), 0

    def start(self):
        for event in self.script[:1]:
            self.events.put(event)

    def feed(self, block):
        self.fed += len(block)
        if self.fed >= len(AUDIO):
            for event in self.script[1:]:
                self.events.put(event)

    def stop(self):
        pass


class Clock:
    def __init__(self):
        self.now = 0.0

    def __call__(self):
        self.now += 0.05
        return self.now


def test_apple_hears_the_whole_clip():
    fake = FakeApple()
    assert commands.by_apple(AUDIO, make=lambda: fake, clock=Clock()) == "Play lofi."
    assert fake.fed == len(AUDIO)


def test_apple_not_installed_or_refused_falls_back(monkeypatch):
    monkeypatch.setattr(commands, "APPLE_READY_SECONDS", 0.2)
    class Missing(FakeApple):
        def start(self):
            raise EngineError("not installed")
    assert commands.by_apple(AUDIO, make=Missing, clock=Clock()) is None
    assert commands.by_apple(AUDIO, make=lambda: FakeApple([("error", "denied")]), clock=Clock()) is None
    assert commands.by_apple(AUDIO, make=lambda: FakeApple([]), clock=Clock()) is None


def test_only_the_command_after_the_name_is_heard_again(monkeypatch):
    from jarvis import app
    jarvis = app.Jarvis.__new__(app.Jarvis)
    jarvis.log = lambda *a: None
    heard = []
    monkeypatch.setattr(app.commands, "transcribe", lambda audio, log: heard.append(audio) or "Jarvis, play Honey Singh song.")
    choose(monkeypatch, "whisper")
    assert jarvis._better(AUDIO, "play honey sing song") == "play honey sing song" and heard == []
    choose(monkeypatch, "model")
    assert jarvis._better(AUDIO, "") == "" and heard == []
    assert jarvis._better(AUDIO, "play honey sing song") == "play Honey Singh song."
    monkeypatch.setattr(app.commands, "transcribe", lambda audio, log: "Play something.")
    assert jarvis._better(AUDIO, "play honey sing song") == "play honey sing song"
