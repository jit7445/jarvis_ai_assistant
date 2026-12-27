"""Live typing: words typed into the browser while the user speaks, until "stop typing"."""
import threading

from jarvis import config, gateway_client

_requested = threading.Event()


def request() -> None:
    """Asked for by the "start typing" action; the app starts it once the reply has been spoken."""
    _requested.set()


def pending() -> bool:
    return _requested.is_set()


def take() -> bool:
    was = _requested.is_set()
    _requested.clear()
    return was


def chosen_engine() -> str:
    """The engine picked on the dashboard; whisper when the gateway can't say."""
    try:
        engine = gateway_client.get("/dictation-settings", timeout=2.0).json().get("engine")
    except (gateway_client.GatewayError, ValueError, AttributeError):
        return config.DEFAULT_DICTATION_ENGINE
    return engine if engine in config.DICTATION_ENGINES else config.DEFAULT_DICTATION_ENGINE
