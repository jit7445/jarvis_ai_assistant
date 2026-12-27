"""The pointer's movement, with fake Quartz and AppKit: nothing here moves the real mouse."""
import math
import random
import types

import pytest

from jarvis.tools import pointer
from jarvis.tools.pointer import Pointer, Window, glide_path, momentum


def test_glide_ends_exactly_on_target_and_eases_in_and_out():
    path = glide_path((0, 0), (600, 0), random.Random(1))
    assert path[-1] == (600, 0)
    steps = [math.dist(a, b) for a, b in zip([(0, 0)] + path, path)]
    middle = steps[len(steps) // 2]
    assert steps[0] < middle and steps[-1] < middle
    assert pointer.GLIDE_MIN_SECONDS <= len(path) * pointer.STEP_SECONDS <= pointer.GLIDE_MAX_SECONDS + 0.01


def test_glide_curves_a_little_but_not_much():
    path = glide_path((0, 0), (1000, 0), random.Random(7))
    furthest = max(abs(y) for _, y in path)
    assert furthest <= pointer.MAX_BOW * 1000


def test_tiny_glide_is_one_step():
    assert glide_path((5, 5), (5.2, 5), random.Random()) == [(5.2, 5)]


@pytest.mark.parametrize("pixels", [720, -600, 3, 1])
def test_momentum_adds_up_and_peaks_in_the_middle(pixels):
    deltas = momentum(pixels, 66)
    assert sum(deltas) == pixels
    if abs(pixels) > 100:
        third = len(deltas) // 3
        assert abs(deltas[0]) < abs(deltas[len(deltas) // 2]) > abs(deltas[-1])
        assert all(d * pixels > 0 for d in deltas[third:-third])


def test_no_movement_no_deltas():
    assert momentum(0, 10) == [] and momentum(10, 0) == []


class FakeQuartz:
    kCGWindowListOptionOnScreenOnly = 1
    kCGWindowListExcludeDesktopElements = 2
    kCGNullWindowID = 0
    kCGEventMouseMoved, kCGEventLeftMouseDown, kCGEventLeftMouseUp = "move", "down", "up"
    kCGMouseButtonLeft = 0
    kCGHIDEventTap = 0
    kCGScrollEventUnitPixel = 0

    def __init__(self, windows, at=(5000.0, 5000.0)):
        self.windows, self.at, self.posted = windows, at, []

    def CGWindowListCopyWindowInfo(self, options, window):
        return self.windows

    def CGEventCreate(self, source):
        return None

    def CGEventGetLocation(self, event):
        return types.SimpleNamespace(x=self.at[0], y=self.at[1])

    def CGEventCreateMouseEvent(self, source, kind, point, button):
        return (kind, point)

    def CGEventCreateScrollWheelEvent(self, source, unit, count, delta):
        return ("wheel", delta)

    def CGEventPost(self, tap, event):
        self.posted.append(event)
        if event[0] == "move":
            self.at = event[1]


class FakeApps:
    def __init__(self, names):
        self.names = list(names)

    def frontmostApplication(self):
        name = self.names.pop(0) if len(self.names) > 1 else self.names[0]
        return types.SimpleNamespace(localizedName=lambda: name, processIdentifier=lambda: 42)


def make(windows=None, front=("Google Chrome",), at=(5000.0, 5000.0)):
    windows = windows if windows is not None else [
        {"kCGWindowOwnerPID": 42, "kCGWindowLayer": 0, "kCGWindowBounds": {"X": 0, "Y": 25, "Width": 1200, "Height": 775}},
        {"kCGWindowOwnerPID": 42, "kCGWindowLayer": 0, "kCGWindowBounds": {"X": 0, "Y": 0, "Width": 50, "Height": 50}},
        {"kCGWindowOwnerPID": 7, "kCGWindowLayer": 0, "kCGWindowBounds": {"X": 0, "Y": 0, "Width": 4000, "Height": 4000}},
    ]
    quartz = FakeQuartz(windows, at)
    apps = FakeApps(front)
    appkit = types.SimpleNamespace(NSWorkspace=types.SimpleNamespace(sharedWorkspace=lambda: apps))
    return Pointer(sleep=lambda s: None, rng=random.Random(3), quartz=quartz, appkit=appkit), quartz


def test_front_window_is_the_browsers_biggest():
    hand, _ = make()
    assert hand.front_window() == Window("Google Chrome", 0, 25, 1200, 775)


@pytest.mark.parametrize("front", [("Code",), ("Terminal",)])
def test_no_window_unless_a_browser_is_in_front(front):
    hand, _ = make(front=front)
    assert hand.front_window() is None


def test_scroll_glides_in_then_flicks_down():
    hand, quartz = make()
    window = hand.front_window()
    assert hand.scroll(window, 700)
    moves = [e for e in quartz.posted if e[0] == "move"]
    wheels = [e[1] for e in quartz.posted if e[0] == "wheel"]
    assert moves and window.contains(moves[-1][1])
    assert sum(wheels) == -700 and quartz.posted.index(moves[-1]) < quartz.posted.index(("wheel", wheels[0]))


def test_scroll_from_inside_does_not_move_the_pointer():
    hand, quartz = make(at=(600.0, 400.0))
    assert hand.scroll(hand.front_window(), 300)
    assert all(e[0] == "wheel" for e in quartz.posted)


def test_click_presses_and_releases_where_it_glided():
    hand, quartz = make()
    window = hand.front_window()
    assert hand.click(window, window.centre)
    assert quartz.posted[-2:] == [("down", window.centre), ("up", window.centre)]


def test_gesture_stops_the_moment_another_app_comes_to_front():
    hand, quartz = make(front=("Google Chrome", "Google Chrome", "Terminal"))
    window = hand.front_window()
    assert not hand.scroll(window, 700)
    assert not any(e[0] in ("wheel", "down") for e in quartz.posted)
