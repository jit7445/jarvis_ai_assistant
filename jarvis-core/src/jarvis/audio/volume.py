"""Turns the Mac's output down while Jarvis listens, so music doesn't drown the command."""
import subprocess

DUCKED_FRACTION = 0.25
# Below this the music is already quiet enough to talk over.
MIN_DUCK_VOLUME = 20


def _osascript(script: str) -> str:
    try:
        return subprocess.run(["osascript", "-e", script], capture_output=True, text=True,
                              timeout=3).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def duck() -> int | None:
    """Lowers the volume; the level to restore, or None when nothing was changed."""
    try:
        level = int(_osascript("output volume of (get volume settings)"))
    except ValueError:
        return None
    if level < MIN_DUCK_VOLUME:
        return None
    _osascript(f"set volume output volume {int(level * DUCKED_FRACTION)}")
    return level


def restore(level: int | None) -> None:
    if level is not None:
        _osascript(f"set volume output volume {int(level)}")
