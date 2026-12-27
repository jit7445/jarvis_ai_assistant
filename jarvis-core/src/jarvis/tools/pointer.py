"""Moves the real mouse pointer and scrolls the way a person does, so the user sees what
Jarvis is doing: a slightly curved glide that speeds up and slows down, a wheel flick with
momentum, a click held for a human moment.

Events go only to Chrome or Safari, checked before every gesture, like the typing.
"""
import math
import random
import time
from collections.abc import Callable
from dataclasses import dataclass

from jarvis import config

Point = tuple[float, float]

GLIDE_MIN_SECONDS, GLIDE_MAX_SECONDS = 0.25, 0.9
GLIDE_SECONDS_PER_PIXEL = 0.0005
STEP_SECONDS = 1 / 120
SCROLL_SECONDS = 0.55
CLICK_HOLD_SECONDS = (0.06, 0.11)
# How far the path bows away from the straight line, as a share of its length.
MAX_BOW = 0.12


@dataclass(frozen=True)
class Window:
    app: str
    x: float
    y: float
    width: float
    height: float

    @property
    def centre(self) -> Point:
        return self.x + self.width / 2, self.y + self.height / 2

    def contains(self, point: Point) -> bool:
        px, py = point
        return self.x <= px <= self.x + self.width and self.y <= py <= self.y + self.height


def _ease(t: float) -> float:
    return t * t * (3 - 2 * t)


def glide_path(start: Point, end: Point, rng: random.Random) -> list[Point]:
    """Points along a gently curved path, closer together at both ends (slow, fast, slow)."""
    (x0, y0), (x1, y1) = start, end
    distance = math.hypot(x1 - x0, y1 - y0)
    if distance < 1:
        return [end]
    seconds = min(GLIDE_MAX_SECONDS, max(GLIDE_MIN_SECONDS, distance * GLIDE_SECONDS_PER_PIXEL))
    steps = max(2, int(seconds / STEP_SECONDS))
    bow = rng.uniform(-MAX_BOW, MAX_BOW) * distance
    nx, ny = -(y1 - y0) / distance, (x1 - x0) / distance
    cx, cy = (x0 + x1) / 2 + nx * bow, (y0 + y1) / 2 + ny * bow
    points = []
    for i in range(1, steps + 1):
        t = _ease(i / steps)
        points.append(((1 - t) ** 2 * x0 + 2 * (1 - t) * t * cx + t * t * x1,
                       (1 - t) ** 2 * y0 + 2 * (1 - t) * t * cy + t * t * y1))
    points[-1] = end
    return points


def momentum(pixels: int, steps: int) -> list[int]:
    """Wheel deltas that rise then fall off, like a flick, adding up to exactly `pixels`."""
    if steps < 1 or pixels == 0:
        return []
    weights = [math.sin(math.pi * (i + 0.5) / steps) ** 1.5 for i in range(steps)]
    total = sum(weights)
    deltas, sent = [], 0
    for i, weight in enumerate(weights):
        target = round(pixels * sum(weights[:i + 1]) / total)
        deltas.append(target - sent)
        sent = target
    return [d for d in deltas if d]


class Pointer:
    def __init__(self, sleep: Callable[[float], None] = time.sleep, rng: random.Random | None = None,
                 quartz=None, appkit=None) -> None:
        if quartz is None:
            import Quartz as quartz
        if appkit is None:
            import AppKit as appkit
        self._q, self._appkit = quartz, appkit
        self._sleep = sleep
        self._rng = rng or random.Random()

    def front_window(self) -> Window | None:
        """The browser's main window when Chrome or Safari is in front, else None."""
        app = self._appkit.NSWorkspace.sharedWorkspace().frontmostApplication()
        if app is None or app.localizedName() not in config.TYPE_APPS:
            return None
        q = self._q
        windows = q.CGWindowListCopyWindowInfo(
            q.kCGWindowListOptionOnScreenOnly | q.kCGWindowListExcludeDesktopElements, q.kCGNullWindowID)
        own = [w for w in windows or [] if w.get("kCGWindowOwnerPID") == app.processIdentifier()
               and w.get("kCGWindowLayer") == 0]
        if not own:
            return None
        bounds = max((w["kCGWindowBounds"] for w in own), key=lambda b: b["Width"] * b["Height"])
        if bounds["Width"] < 100 or bounds["Height"] < 100:
            return None
        return Window(app.localizedName(), bounds["X"], bounds["Y"], bounds["Width"], bounds["Height"])

    def _still_front(self, window: Window) -> bool:
        app = self._appkit.NSWorkspace.sharedWorkspace().frontmostApplication()
        return app is not None and app.localizedName() == window.app

    def location(self) -> Point:
        point = self._q.CGEventGetLocation(self._q.CGEventCreate(None))
        return point.x, point.y

    def _post(self, event) -> None:
        self._q.CGEventPost(self._q.kCGHIDEventTap, event)

    def glide(self, window: Window, to: Point) -> bool:
        for point in glide_path(self.location(), to, self._rng):
            if not self._still_front(window):
                return False
            self._post(self._q.CGEventCreateMouseEvent(None, self._q.kCGEventMouseMoved, point,
                                                       self._q.kCGMouseButtonLeft))
            self._sleep(STEP_SECONDS)
        return True

    def into(self, window: Window) -> bool:
        """Over the page: a glide to near its middle, unless the pointer is already inside."""
        if window.contains(self.location()):
            return True
        cx, cy = window.centre
        jitter = self._rng.uniform(-0.05, 0.05)
        return self.glide(window, (cx + jitter * window.width, cy + jitter * window.height))

    def scroll(self, window: Window, pixels: int) -> bool:
        """Positive pixels scroll down the page."""
        if not self.into(window):
            return False
        steps = max(1, int(SCROLL_SECONDS / STEP_SECONDS))
        for delta in momentum(pixels, steps):
            if not self._still_front(window):
                return False
            # Wheel values count up the page; a scroll down is negative.
            self._post(self._q.CGEventCreateScrollWheelEvent(None, self._q.kCGScrollEventUnitPixel, 1, -delta))
            self._sleep(STEP_SECONDS)
        return True

    def click(self, window: Window, at: Point) -> bool:
        if not self.glide(window, at) or not self._still_front(window):
            return False
        q = self._q
        self._post(q.CGEventCreateMouseEvent(None, q.kCGEventLeftMouseDown, at, q.kCGMouseButtonLeft))
        self._sleep(self._rng.uniform(*CLICK_HOLD_SECONDS))
        self._post(q.CGEventCreateMouseEvent(None, q.kCGEventLeftMouseUp, at, q.kCGMouseButtonLeft))
        return True
