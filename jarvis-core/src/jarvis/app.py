import argparse
import queue
import re
import signal
import subprocess
import threading
import time

import AppKit
import numpy as np
from ApplicationServices import AXIsProcessTrustedWithOptions, kAXTrustedCheckOptionPrompt
from PyObjCTools import AppHelper

from jarvis import config, dictation, gateway_client
from jarvis.audio.listener import Listener
from jarvis.audio import volume
from jarvis.audio.wav import read
from jarvis.audio.recorder import Recorder
from jarvis.core import assistant
from jarvis.core.assistant import Hooks, State
from jarvis.core.wake import ends_conversation, find_wake, is_quit, split_wake
from jarvis.dictation import engines
from jarvis.dictation.session import Session
from jarvis.speech import commands, stt, tts
from jarvis.tools import browser
from jarvis.ui.overlay import Overlay
from jarvis import coding
from jarvis.video import live

RIGHT_OPTION_KEYCODE = 61
# Device-dependent bit for the right-hand Option key (NX_DEVICERALTKEYMASK); the public
# NSEventModifierFlagOption does not say which side is down.
RIGHT_OPTION_FLAG = 0x40
MIN_HOLD_SECONDS = 0.25
MAX_HOLD_SECONDS = 15.0
COMMAND_WAIT_SECONDS = 6.0
# After each reply in a conversation: how long Jarvis waits for the next command before it goes
# back to waiting for its name, and the most follow-ups one conversation may run.
FOLLOW_UP_SECONDS = 8.0
MAX_FOLLOW_UPS = 30
GREETING = "How can I help you today?"
STARTUP_GREETING = "Hello, I'm Jarvis. How can I help you today?"
FOLLOW_UP_PROMPT = "Listening\u2026 say \u201cstop\u201d when you\u2019re done."
# While a video or reels play: how long Jarvis keeps listening for "next" or "pause" after the
# last one, and the only actions it takes without its name, so a song's words do nothing.
MEDIA_IDLE_SECONDS = 10 * 60
MEDIA_PROMPT = "Say \u201cnext\u201d, \u201cpause\u201d or \u201cstop\u201d."
MEDIA_TOOLS = {"browser.next", "browser.previous", "browser.scroll", "browser.pause", "browser.play",
               "browser.open_site", "browser.search", "browser.focus_search", "dictation.start"}
# Without the name while something plays, only a sentence asking for one of these goes to the
# model; any other words are the video's.
MEDIA_ASK = re.compile(r"\b(?:scroll|pause|resume|skip|next|previous|go back|play (?:the )?next)\b",
                       re.IGNORECASE)
# Gap after Jarvis stops talking before the microphone counts again, so the tail of its own
# voice is not heard as a new utterance.
COOLDOWN_SECONDS = 0.4
# Live captions while a command is spoken: how often they refresh, and the least audio worth it.
CAPTION_SECONDS = 0.7
CAPTION_MIN_SAMPLES = config.SAMPLE_RATE * 6 // 10

SOUNDS = {
    "start": "/System/Library/Sounds/Pop.aiff",
    "stop": "/System/Library/Sounds/Bottle.aiff",
    "error": "/System/Library/Sounds/Basso.aiff",
}


# Jobs still owed after the one before them ran; overheard audio is not.
OWED = ("announce", "text", "listen")


def cue(name: str) -> subprocess.Popen:
    return subprocess.Popen(["afplay", SOUNDS[name]])


def cue_then_listen() -> None:
    # The microphone would otherwise record Jarvis's own chime as the start of the reply.
    try:
        cue("start").wait(timeout=1.0)
    except subprocess.TimeoutExpired:
        pass


class Jarvis:
    def __init__(self, mute: bool = False, quit_when_done: bool = False,
                 verbose: bool = False, wake: bool = False, planner=None) -> None:
        self.overlay = Overlay(on_close=self.close)
        self.recorder = Recorder(on_level=self._level)
        self.listener = Listener(on_utterance=self._utterance, on_level=self._wake_level)
        self.mute = mute
        self.quit_when_done = quit_when_done
        self.verbose = verbose
        self.wake = wake
        self.planner = planner
        self.api_on = False
        self.hotkey = False
        self.listen_lock = threading.Lock()
        self.in_conversation = False
        self.jobs: queue.Queue[tuple[str, object]] = queue.Queue()
        self.utterances: queue.Queue[np.ndarray] = queue.Queue()
        self.awaiting_command = threading.Event()
        self.quitting = False
        self.busy = False
        self.holding = False
        self.cancelled = False
        self.pressed_at = 0.0
        self.session = 0
        live.on_auto_stop(lambda result: self.jobs.put(("announce", result)))
        coding.on_reply(lambda result: self.jobs.put(("announce", result)))
        coding.set_log(self.log)
        threading.Thread(target=self._work, daemon=True).start()

    def log(self, label: str, text: str = "") -> None:
        if self.verbose:
            print(f"{label:>10}  {text}", flush=True)

    def _level(self, value: float) -> None:
        AppHelper.callAfter(self.overlay.level, value)

    def _wake_level(self, value: float) -> None:
        if self.awaiting_command.is_set():
            self._level(value)

    def _utterance(self, audio: np.ndarray) -> None:
        if self.awaiting_command.is_set():
            self.utterances.put(audio)
        else:
            self.jobs.put(("utterance", audio))

    def _publish(self, state: State, text: str) -> None:
        if self.api_on:
            threading.Thread(target=gateway_client.post_event, args=(state.value, text),
                             daemon=True).start()

    def _show(self, state: State, text: str) -> None:
        self.log(state.value, text)
        self._publish(state, text)
        if state is State.FAILED:
            cue("error")
        AppHelper.callAfter(self.overlay.show, state, text)

    def _speak(self, text: str) -> None:
        if not self.mute:
            tts.speak(text)

    def _listen(self, seconds: float) -> np.ndarray:
        cue_then_listen()
        audio = self.recorder.record_for(seconds)
        cue("stop")
        return audio

    def _hooks(self) -> Hooks:
        return Hooks(show=self._show, speak=self._speak,
                     transcribe=lambda audio: commands.transcribe(audio, self.log),
                     listen=self._listen, quit=self._quit,
                     planner=self.planner, log=self.log, context=self._context)

    def _context(self) -> str | None:
        if browser.media_started.is_set():
            return "A video or song Jarvis started is playing in Chrome."
        return None

    @property
    def idle_text(self) -> str:
        if live.active():
            return "Taking video notes\u2026 say \u201cJarvis, stop notes\u201d."
        return "Say \u201cJarvis\u201d to talk." if self.wake else "Hold right Option to talk."

    def settle(self, after: float = 0.0) -> None:
        """Back to the idle card while Jarvis keeps running; one-shot runs just hide."""
        if self.quit_when_done or self.quitting:
            self.overlay.hide(after)
        else:
            self.overlay.rest(self.idle_text, after)

    def close(self) -> None:
        print("Jarvis closed.", flush=True)
        self.overlay.dismiss()
        AppHelper.callLater(0.4, AppHelper.stopEventLoop)

    def _quit(self) -> None:
        self.quitting = True
        print("Jarvis stopped by voice.", flush=True)

    def _await_command(self, prompt: str = "Yes?", seconds: float = COMMAND_WAIT_SECONDS,
                       say: bool = False, media: bool = False) -> np.ndarray:
        """The next utterance, or silence. With media playing there is no chime and the volume
        stays up, since it waits the whole time the video plays."""
        while not self.utterances.empty():
            self.utterances.get_nowait()
        AppHelper.callAfter(self.overlay.show, State.LISTENING, prompt)
        self._publish(State.LISTENING, prompt)
        if say:
            self._speak(prompt)
            time.sleep(COOLDOWN_SECONDS)
        ducked = None if media else volume.duck()
        if not media:
            cue_then_listen()
        self.awaiting_command.set()
        self.listener.enabled = True
        heard = threading.Event()
        if not media:
            threading.Thread(target=self._captions, args=(prompt, heard), daemon=True).start()
        try:
            audio = self.utterances.get(timeout=seconds)
            if not media:
                cue("stop")
            return audio
        except queue.Empty:
            return np.zeros(0, dtype=np.int16)
        finally:
            heard.set()
            self.listener.enabled = False
            self.awaiting_command.clear()
            volume.restore(ducked)

    def _captions(self, prompt: str, heard: threading.Event) -> None:
        """The words so far on the card while the user speaks a command, so a mishearing shows
        before Jarvis acts on it. Always local whisper: nothing leaves the Mac for a caption."""
        if stt.server is None or not stt.server.ready:
            return
        shown = ""
        while not heard.wait(CAPTION_SECONDS):
            audio = self.listener.heard_so_far()
            if audio is None or len(audio) < CAPTION_MIN_SAMPLES:
                continue
            try:
                text = " ".join(stt.transcribe(audio).split())
            except Exception:
                return
            if heard.is_set():
                return
            if text and text != shown and not stt.is_noise(text):
                shown = text
                AppHelper.callAfter(self.overlay.show, State.LISTENING, text)
                self._publish(State.LISTENING, text)

    def _on_utterance(self, audio: np.ndarray) -> bool:
        """Handle overheard speech; True if it was meant for Jarvis."""
        if stt.is_silent(audio):
            return False
        text = stt.transcribe(audio)
        if is_quit(text) or ends_conversation(text):
            assistant.handle_text(text, self._hooks())
            return True
        command = None if stt.is_noise(text) else find_wake(text)
        if command is None:
            self.log("ignored", text)
            return False
        self.log("wake")
        self.converse(self._better(audio, command) or None)
        return True

    def _better(self, audio: np.ndarray, command: str) -> str:
        """The command after "Jarvis", heard again by the engine chosen on the Voice page; whisper
        found the name, since only a command may leave the Mac."""
        if not command or commands.chosen() == "whisper":
            return command
        heard = commands.transcribe(audio, self.log)
        again = find_wake(heard)
        return again if again else command

    def converse(self, first: str | None, greeting: str = GREETING) -> None:
        """One conversation: the first command, then follow-ups without the wake word until the
        user says "stop" (or similar), goes quiet, or quits."""
        hooks = self._hooks()
        self.in_conversation = True
        hooks.end = lambda: setattr(self, "in_conversation", False)
        browser.media_started.clear()
        try:
            if first:
                assistant.handle_text(first, hooks)
            else:
                self.log("greeting", greeting)
                startup = greeting == STARTUP_GREETING
                audio = self._await_command(greeting, FOLLOW_UP_SECONDS if startup else COMMAND_WAIT_SECONDS,
                                            say=True)
                if stt.is_silent(audio) and startup:
                    # Nobody answered the hello; that is no failure worth saying aloud.
                    self.log("conversation", "no answer to the hello")
                    return
                assistant.handle(audio, hooks)
                if stt.is_silent(audio):
                    return
            for _ in range(MAX_FOLLOW_UPS):
                # Live typing takes the microphone next; the conversation ends with it.
                if not self.in_conversation or self.quitting or dictation.pending():
                    return
                if browser.media_started.is_set():
                    self.media_controls(hooks)
                    return
                time.sleep(COOLDOWN_SECONDS)
                audio = self._await_command(FOLLOW_UP_PROMPT, FOLLOW_UP_SECONDS)
                if stt.is_silent(audio):
                    self.log("conversation", "ended after silence")
                    return
                self._show(State.THINKING, "")
                text = commands.transcribe(audio, self.log)
                if stt.is_noise(text):
                    # Music or a noise, not an answer: keep listening.
                    self.log("ignored", text or "noise")
                    continue
                command = split_wake(text)
                command = text if command is None else command
                if command:
                    assistant.handle_text(command, hooks)
        finally:
            self.in_conversation = False

    def media_controls(self, hooks: Hooks) -> None:
        """Follow-ups while something plays: "next", "pause", "scroll" and the like work without the
        name; anything else needs "Jarvis", or it is the video's own sound."""
        self.log("media", "listening for next, pause or stop")
        speak = hooks.speak
        hooks.speak = lambda message: None
        show = hooks.show
        # Replies would talk over the video; only a failure is said aloud.
        hooks.show = lambda state, text: (show(state, text),
                                          speak(text) if state is State.FAILED else None)
        idle_until = time.monotonic() + MEDIA_IDLE_SECONDS
        while self.in_conversation and not self.quitting and not dictation.pending():
            left = idle_until - time.monotonic()
            if left <= 0:
                self.log("media", "no command for a while")
                return
            audio = self._await_command(MEDIA_PROMPT, min(left, 30.0), media=True)
            if stt.is_silent(audio):
                continue
            text = stt.transcribe(audio)
            if stt.is_noise(text):
                continue
            named = find_wake(text)
            command = text if named is None else self._better(audio, named)
            if not command:
                continue
            if is_quit(command, addressed=True) or ends_conversation(command, addressed=True):
                hooks.speak = speak
                assistant.handle_text(command, hooks)
                return
            ruled = assistant.rules(command)
            if named is None and (not ruled or any(i.tool not in MEDIA_TOOLS for i in ruled)) \
                    and not MEDIA_ASK.search(command):
                self.log("ignored", text)
                continue
            assistant.handle_text(command, hooks)
            idle_until = time.monotonic() + MEDIA_IDLE_SECONDS

    def _work(self) -> None:
        while True:
            kind, audio = self.jobs.get()
            self.busy = True
            self.listener.enabled = False
            shown = True
            try:
                if kind == "announce":
                    self._show(State.DONE if audio.ok else State.FAILED, audio.message)
                    self._speak(audio.message)
                elif kind == "text":
                    text, waiter = audio
                    hooks = self._hooks()
                    speak = hooks.speak
                    hooks.speak = lambda message: (waiter.update(reply=message), speak(message))
                    try:
                        assistant.handle_text(text, hooks)
                    finally:
                        waiter["done"].set()
                elif kind == "listen":
                    try:
                        self.converse(None)
                    finally:
                        if not self.wake:
                            # --no-wake promises no open microphone between commands.
                            self.listener.stop()
                elif kind == "greet":
                    # The startup greeting asks a question, so the answer needs no "Jarvis".
                    self.converse(None, STARTUP_GREETING)
                elif kind == "utterance":
                    shown = self._on_utterance(audio)
                else:
                    assistant.handle(audio, self._hooks())
                if dictation.take():
                    self.dictate()
            except Exception:
                self.log("error", "listener job failed")
            finally:
                if shown:
                    AppHelper.callAfter(self.settle, 1.5)
                pending = []
                while not self.jobs.empty():
                    job = self.jobs.get_nowait()
                    if job[0] in OWED:
                        pending.append(job)
                for job in pending:
                    self.jobs.put(job)
                time.sleep(COOLDOWN_SECONDS)
                self.busy = False
                if self.quitting:
                    AppHelper.callLater(1.0, AppHelper.stopEventLoop)
                    return
                self.listener.enabled = self.wake
                if self.quit_when_done:
                    AppHelper.callLater(2.5, AppHelper.stopEventLoop)

    def dictate(self) -> None:
        """Type what the user says into the browser until "stop typing", with the engine chosen
        on the dashboard. Runs on the job thread, so nothing else hears the microphone meanwhile."""
        name = dictation.chosen_engine()
        self.log("dictation", name)
        if browser.ready_to_type() == "search":
            self.log("dictation", "typing into the search box")
        engine = engines.make(name)
        opened = not self.listener.running
        if opened:
            self.listener.start(enabled=False)
        self.listener.enabled = False
        time.sleep(COOLDOWN_SECONDS)
        cue_then_listen()
        self.listener.tap = engine.feed
        try:
            result = Session(engine, show=lambda text: self._show(State.LISTENING, text)).run()
        finally:
            self.listener.tap = None
            if opened and not self.wake:
                self.listener.stop()
        cue("stop")
        self._show(State.DONE if result.ok else State.FAILED, result.message)
        self._speak(result.message)

    def run_text(self, text: str, timeout: float = 600.0) -> str:
        """A typed command from the browser, through the same queue and pipeline as speech."""
        waiter = {"done": threading.Event(), "reply": ""}
        self.jobs.put(("text", (text, waiter)))
        if not waiter["done"].wait(timeout):
            return "Jarvis is still busy with that."
        return waiter["reply"] or "Done."

    def listen_now(self) -> bool:
        """Listen for one command as if the wake word had been heard; False while busy."""
        # API requests arrive on several threads at once, as a double click does.
        with self.listen_lock:
            if self.busy or self.holding or self.quitting:
                return False
            self.busy = True
            # Overheard speech queued now would run first, and must not stand in for this request.
            self.listener.enabled = False
            if not self.listener.running:
                # With --no-wake the microphone stream was never opened; open it, but deaf until asked.
                self.listener.start(enabled=False)
            self.jobs.put(("listen", None))
            return True

    def process(self, audio: np.ndarray) -> None:
        self.busy = True
        self.jobs.put(("command", audio))

    def press(self) -> None:
        if self.busy or self.holding:
            return
        self.listener.enabled = False
        self.holding, self.cancelled = True, False
        self.pressed_at = time.monotonic()
        self.session += 1
        session = self.session
        cue("start")
        self.overlay.show(State.LISTENING, "")
        self._publish(State.LISTENING, "")
        self.recorder.start()
        AppHelper.callLater(MAX_HOLD_SECONDS, lambda: self.session == session and self.release())

    def release(self) -> None:
        if not self.holding:
            return
        self.holding = False
        audio = self.recorder.stop()
        if self.cancelled or time.monotonic() - self.pressed_at < MIN_HOLD_SECONDS:
            self.settle()
            self.listener.enabled = self.wake
            return
        cue("stop")
        self.process(audio)

    def on_event(self, event) -> None:
        if event.type() != AppKit.NSEventTypeFlagsChanged:
            # Option held with a key, click, drag or scroll is a shortcut, not push-to-talk.
            if self.holding:
                self.cancelled = True
            return
        if event.keyCode() != RIGHT_OPTION_KEYCODE:
            return
        if event.modifierFlags() & RIGHT_OPTION_FLAG:
            self.press()
        else:
            self.release()

    def install_hotkey(self) -> bool:
        trusted = AXIsProcessTrustedWithOptions({kAXTrustedCheckOptionPrompt: True})
        mask = (AppKit.NSEventMaskFlagsChanged | AppKit.NSEventMaskKeyDown
                | AppKit.NSEventMaskLeftMouseDown | AppKit.NSEventMaskRightMouseDown
                | AppKit.NSEventMaskOtherMouseDown | AppKit.NSEventMaskScrollWheel)
        AppKit.NSEvent.addGlobalMonitorForEventsMatchingMask_handler_(mask, self.on_event)
        AppKit.NSEvent.addLocalMonitorForEventsMatchingMask_handler_(
            mask, lambda e: (self.on_event(e), e)[1])
        return bool(trusted)

    def voice(self) -> dict:
        """How this run hears and speaks, for the dashboard's Voice page."""
        return {"wake": self.wake, "hotkey": self.hotkey, "mute": self.mute, "voice": config.VOICE,
                "whisper": config.WHISPER_MODEL.stem.removeprefix("ggml-"),
                "appleDictation": config.DICTATE_HELPER.exists()}

    def start_wake(self) -> None:
        self.listener.start()


def main() -> None:
    parser = argparse.ArgumentParser(prog="jarvis", description="Jarvis voice assistant.")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--once", action="store_true", help="listen for 5 s now, act, then quit")
    mode.add_argument("--wav", help="run one command from a 16 kHz WAV file, then quit")
    parser.add_argument("--no-wake", action="store_true",
                        help="hotkey only; do not keep the microphone open for 'Jarvis'")
    parser.add_argument("--mute", action="store_true", help="show replies without speaking")
    parser.add_argument("--verbose", action="store_true", help="print each state to the terminal")
    parser.add_argument("--offline", action="store_true",
                        help="never ask the language model, even when the gateway has one")
    args = parser.parse_args()

    from jarvis.planner import gateway
    planner = None if args.offline else gateway.from_environment()

    config.WORKSPACE.mkdir(exist_ok=True)
    from jarvis.speech.server import WhisperServer
    stt.server = WhisperServer()
    stt.server.start_in_background()
    app = AppKit.NSApplication.sharedApplication()
    app.setActivationPolicy_(AppKit.NSApplicationActivationPolicyAccessory)
    one_shot = bool(args.once or args.wav)
    jarvis = Jarvis(mute=args.mute, quit_when_done=one_shot, verbose=args.verbose,
                    wake=not (args.no_wake or one_shot), planner=planner)
    secret = gateway_client.token()
    if secret:
        from jarvis import api
        api.serve(api.create_app(secret, config.CORE_PORT, jarvis.run_text, jarvis.listen_now,
                                  jarvis.voice), config.CORE_PORT)
        jarvis.api_on = True
        print(f"Core API on http://{config.LOCALHOST}:{config.CORE_PORT} (token required).",
              flush=True)
    else:
        print(f"Core API off and no language model: {config.TOKEN_ENV} is not set. Start both services "
              "with scripts/dev.sh.", flush=True)
    if planner is not None:
        print("Language model on, through the gateway: it decides every command but short exact ones "
              "such as \"next\" or \"pause\".", flush=True)

    if args.wav:
        _, audio = read(args.wav)
        AppHelper.callLater(0.2, lambda: jarvis.process(audio if audio.ndim == 1 else audio[:, 0]))
    elif args.once:
        def listen_once():
            jarvis.overlay.show(State.LISTENING, "")
            cue("start")

            def record():
                audio = jarvis.recorder.record_for(5.0)
                cue("stop")
                jarvis.process(audio)
            threading.Thread(target=record, daemon=True).start()
        AppHelper.callLater(0.2, listen_once)
    else:
        hotkey = jarvis.hotkey = jarvis.install_hotkey()
        if jarvis.wake:
            jarvis.start_wake()
            jarvis.jobs.put(("greet", None))
        lines = ["Jarvis is ready. Ctrl+C to quit."]
        if jarvis.wake:
            lines.append("  Say \"Jarvis\", \"hi Jarvis\" or \"hello Jarvis\", alone or followed by a command."
                         "\n  The microphone stays on while Jarvis runs; --no-wake turns that off.")
        if hotkey:
            lines.append("  Or hold the right Option key, speak, and let go.")
        else:
            lines.append("  The Option hotkey needs Accessibility permission for this terminal app.")
        print("\n".join(lines), flush=True)
        AppHelper.callLater(0.2, jarvis.settle)

    signal.signal(signal.SIGINT, lambda *_: AppHelper.stopEventLoop())
    signal.signal(signal.SIGTERM, lambda *_: AppHelper.stopEventLoop())
    # Python runs signal handlers only between bytecodes; while AppKit's run loop sleeps that never
    # happens, so this timer wakes the interpreter often enough for Ctrl+C to land.
    AppKit.NSTimer.scheduledTimerWithTimeInterval_repeats_block_(0.25, True, lambda timer: None)
    AppHelper.runEventLoop()
    stt.server.stop()
    if live.active():
        print("Saving your video notes before quitting...", flush=True)
        print(live.stop().message, flush=True)


if __name__ == "__main__":
    main()
