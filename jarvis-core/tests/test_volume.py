"""Ducking the Mac's volume while Jarvis listens, without touching the real volume."""
import subprocess

from jarvis.audio import volume


def fake(monkeypatch, level):
    scripts = []

    def run(argv, **kwargs):
        scripts.append(argv[-1])
        out = str(level) if "get volume" in argv[-1] else ""
        return subprocess.CompletedProcess(argv, 0, stdout=out, stderr="")
    monkeypatch.setattr(volume.subprocess, "run", run)
    return scripts


def test_loud_music_is_turned_down_and_back(monkeypatch):
    scripts = fake(monkeypatch, 80)
    level = volume.duck()
    volume.restore(level)
    assert level == 80
    assert scripts[1:] == ["set volume output volume 20", "set volume output volume 80"]


def test_quiet_output_is_left_alone(monkeypatch):
    scripts = fake(monkeypatch, 10)
    volume.restore(volume.duck())
    assert len(scripts) == 1


def test_unreadable_volume_changes_nothing(monkeypatch):
    scripts = fake(monkeypatch, "missing value")
    volume.restore(volume.duck())
    assert len(scripts) == 1
