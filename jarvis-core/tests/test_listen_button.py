"""The dashboard's mic button, without a microphone or the AppKit run loop."""
import queue
import threading

import pytest

from jarvis import app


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
    jarvis._await_command = lambda: None
    jarvis._hooks = lambda: None
    jarvis.quitting = True
    jarvis.jobs.put(("listen", None))
    jarvis._work()
    assert jarvis.listener.stops == stops
