import os
from pathlib import Path

CORE_DIR = Path(__file__).resolve().parents[3]
WORKSPACE = CORE_DIR / "workspace"

VOICE = "Samantha"

WHISPER_CLI = CORE_DIR / "whisper.cpp" / "build" / "bin" / "whisper-cli"
# Kept running with the model loaded, so a command does not pay the load cost each time.
WHISPER_SERVER = CORE_DIR / "whisper.cpp" / "build" / "bin" / "whisper-server"
WHISPER_SERVER_START_SECONDS = 60.0
WHISPER_MODELS = CORE_DIR / "whisper.cpp" / "models"


def _whisper_model(env=os.environ) -> Path:
    """JARVIS_WHISPER_MODEL (such as base.en) when set; else small.en, which hears names far
    better for about half a second more per command, when it has been downloaded; else base.en."""
    named = env.get("JARVIS_WHISPER_MODEL", "").strip()
    if named:
        return WHISPER_MODELS / f"ggml-{named.removeprefix('ggml-').removesuffix('.bin')}.bin"
    small = WHISPER_MODELS / "ggml-small.en.bin"
    return small if small.exists() else WHISPER_MODELS / "ggml-base.en.bin"


WHISPER_MODEL = _whisper_model()
SAMPLE_RATE = 16000
# Without this, base.en splits "Jarvis, create" into "Jarv is created". Names in it are deliberately
# not ones the user is likely to say, so they don't bias real folder names. Tested on silence and
# noise: it never reproduces a command.
WHISPER_PROMPT = (
    "Jarvis, create a folder called Projects. Jarvis, make a note called groceries. "
    "Jarvis, read me groceries. Jarvis, what's in my workspace? Jarvis, open Safari. "
    "Jarvis, open the demo repo in VS Code. Jarvis, tell Claude to add tests. "
    "Jarvis, play a song on YouTube. Next. Pause. Scroll down. Open reels. Start typing."
)

# Spoken name (lowercase) to the macOS app it opens. Only you edit this; no command can change it.
ALLOWED_APPS = {
    "safari": "Safari",
    "notes": "Notes",
    "music": "Music",
    "calendar": "Calendar",
    "chrome": "Google Chrome",
    "google chrome": "Google Chrome",
    "google": "Google Chrome",
    "crome": "Google Chrome",
}
# Refused even if added above: any of these gives a voice command shell or system access.
BANNED_APPS = {"terminal", "iterm", "iterm2", "script editor", "keychain access", "system settings",
               "system preferences", "automator", "shortcuts", "console", "activity monitor"}

# Browser actions. Sites are a fixed list: a spoken name never becomes a URL by itself.
BROWSER = "Google Chrome"
SITES = {
    "youtube": "https://www.youtube.com",
    "google": "https://www.google.com",
    "gmail": "https://mail.google.com",
    "google maps": "https://www.google.com/maps",
    "maps": "https://www.google.com/maps",
    "github": "https://github.com",
    "wikipedia": "https://en.wikipedia.org",
    "linkedin": "https://www.linkedin.com",
    "chatgpt": "https://chatgpt.com",
    "claude": "https://claude.ai",
    "amazon": "https://www.amazon.in",
    "netflix": "https://www.netflix.com",
    "spotify": "https://open.spotify.com",
    "twitter": "https://x.com",
    "x": "https://x.com",
    "reddit": "https://www.reddit.com",
    "stack overflow": "https://stackoverflow.com",
    "instagram": "https://www.instagram.com/",
    "instagram reels": "https://www.instagram.com/reels/",
    "reels": "https://www.instagram.com/reels/",
    "youtube shorts": "https://www.youtube.com/shorts/",
    "shorts": "https://www.youtube.com/shorts/",
}
# {q} is the search text, URL-encoded.
SEARCH_URLS = {
    "youtube": "https://www.youtube.com/results?search_query={q}",
    "google": "https://www.google.com/search?q={q}",
    "google maps": "https://www.google.com/maps/search/{q}",
    "maps": "https://www.google.com/maps/search/{q}",
    "github": "https://github.com/search?q={q}",
    "wikipedia": "https://en.wikipedia.org/w/index.php?search={q}",
    "amazon": "https://www.amazon.in/s?k={q}",
    "linkedin": "https://www.linkedin.com/search/results/all/?keywords={q}",
    "reddit": "https://www.reddit.com/search/?q={q}",
    "stack overflow": "https://stackoverflow.com/search?q={q}",
    "spotify": "https://open.spotify.com/search/{q}",
    "netflix": "https://www.netflix.com/search?q={q}",
    "x": "https://x.com/search?q={q}",
    "twitter": "https://x.com/search?q={q}",
}
# Typing goes only to these apps, checked in the same script that types, so focus can't move between.
TYPE_APPS = ("Google Chrome", "Safari")
MAX_TYPED_CHARS = 500

# Live typing ("start typing"): which engine hears the words is chosen on the dashboard, and
# whisper (on this Mac, already running) when the gateway can't say.
DICTATION_ENGINES = ("apple", "whisper", "gemini", "model")
DEFAULT_DICTATION_ENGINE = "whisper"
# Built by jarvis-core/dictation-helper/build.sh; see that script for why it lives here.
DICTATE_HELPER = Path(os.environ.get("JARVIS_DICTATE_HELPER") or
                      Path.home() / "Library" / "Application Support" / "Jarvis" / "bin" / "jarvis-dictate")
DICTATION_SILENCE_SECONDS = 30.0
DICTATION_MAX_SECONDS = 15 * 60
DICTATION_MAX_CHARS = 5000
# osascript takes about a fifth of a second per call, so the page is updated at most this often.
DICTATION_TYPE_INTERVAL = 0.3

# Two local services (Phase 10). Core owns the Mac and makes no internet request; the gateway
# owns the network (the language model, Wikipedia, YouTube) and the browser UI. Both bind to 127.0.0.1 and
# share a secret from the environment, created fresh by scripts/dev.sh.
LOCALHOST = "127.0.0.1"
CORE_PORT = int(os.environ.get("JARVIS_CORE_PORT", "8765"))
GATEWAY_PORT = int(os.environ.get("JARVIS_GATEWAY_PORT", "4300"))
TOKEN_ENV = "JARVIS_CORE_TOKEN"
TOKEN_HEADER = "X-Jarvis-Token"
MAX_UPLOAD_BYTES = 400 * 1024 * 1024


def _seconds(name: str, default: float) -> float:
    try:
        value = float(os.environ.get(name, default))
    except ValueError:
        return default
    return value if value > 0 else default


# Waits for the gateway's answers. The gateway enforces the real deadline per model (longer for one
# on this Mac, which may have to load first), so these only need to outlast the longest of them.
PLANNER_TIMEOUT_SECONDS = max(_seconds("JARVIS_PLAN_TIMEOUT_SECONDS", 15.0), 60.0) + 5
SUMMARY_TIMEOUT_SECONDS = max(_seconds("JARVIS_SUMMARY_TIMEOUT_SECONDS", 90.0), 600.0) + 30
DOWNLOAD_TIMEOUT_SECONDS = 600.0

# Research notes are written here; the sources must be Wikipedia pages.
RESEARCH_DIR = "research"
WIKI_PAGE_PREFIX = "https://en.wikipedia.org/wiki/"

# Video notes. Video and audio files may be read anywhere in the home folder, read-only, by these
# extensions only; the audio is transcribed on this Mac and only the text goes to the gateway.
VIDEO_DIR = "videos"
MEDIA_SUFFIXES = (".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi", ".mp3", ".m4a", ".wav", ".aac")
MAX_VIDEO_SECONDS = 90 * 60
MAX_TRANSCRIPT_CHARS = 200_000
FFMPEG_CANDIDATES = ("/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg")
# Live video notes stop by themselves after this much quiet (video paused or finished).
LIVE_SILENCE_STOP_SECONDS = 5 * 60

# Coding by voice: any git repository in the home folder can be opened in VS Code, and prompts go
# to the Claude Code extension through its own link, filled in but not sent until a spoken yes.
VSCODE_APP = "Visual Studio Code"
# The code command focuses a folder's existing window; open -a makes an untitled workspace.
VSCODE_CLI_CANDIDATES = ("/usr/local/bin/code", "/opt/homebrew/bin/code",
                         "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code")
VSCODE_PROCESS = "Code"
CLAUDE_CODE_URI = "vscode://anthropic.claude-code/open"
REPO_SEARCH_DEPTH = 5
REPO_SKIP = {"Library", "Applications", "node_modules", "venv", "dist", "build", "target",
             "Pictures", "Music", "Movies", "whisper.cpp", "site-packages", "__pycache__"}
MAX_PROMPT_CHARS = 2000
REVIEW_PROMPT = (
    "Review the uncommitted changes in this repository (git diff, plus any new files). "
    "List bugs, risky code and missing tests, most important first, with file and line. "
    "Do not change any files."
)
# Claude Code writes each conversation to ~/.claude/projects/<folder with non-alphanumerics as ->/.
CLAUDE_PROJECTS = Path.home() / ".claude" / "projects"
CLAUDE_REPLY_WAIT_SECONDS = 15 * 60
SPOKEN_REPLY_CHARS = 700
