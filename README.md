# Jarvis

A voice assistant for macOS on Apple Silicon. Say "Jarvis" (or hold the right Option key), speak, and Jarvis acts on your Mac and answers out loud. Speech is transcribed on your Mac; only sentences Jarvis does not understand on its own go to a language model of your choice: Gemini, Claude, OpenAI or any OpenAI-compatible API, or a local model in Ollama that never leaves the Mac.

## Features

| Feature | Try saying |
| --- | --- |
| Wake word and push-to-talk | "Jarvis", "hi Jarvis", or hold the right Option key |
| Folders and notes in your workspace | "Create a folder called Research", "make a note called groceries saying milk and eggs", "read me groceries", "what's in my workspace" |
| Delete, after asking (to the Trash) | "Delete groceries", "delete everything in my workspace" |
| Open allowlisted apps | "Open Safari", "open my Chrome browser" |
| Chat | "How are you?", "tell me a joke", "explain it" |
| Research notes with sources (Wikipedia) | "Look up black holes and save me a note" |
| Notes from videos | "Make notes from this video" (YouTube, QuickTime, or any app by listening to the Mac's sound), "make notes from the video called lecture 3", "Jarvis, stop notes" |
| Coding with Claude Code in VS Code | "Open code mining project in VS Code", "explain this code", "tell Claude to add tests", "review the code", "accept the changes", "what did Claude say" |
| Browser | "Search lofi music on YouTube", "open Gmail", "type hello world", "press enter" |
| Play and scroll | "Play Arijit Singh songs" plays the first YouTube video; "open reels"; then "next", "previous", "pause", "scroll down" without the name while it plays |
| Choose who hears commands | Whisper or Apple on this Mac, or a Gemini or OpenAI-compatible model from the Models page (Voice page) |
| Live typing | "Start typing": Jarvis types into Chrome as you speak until "stop typing"; pick Apple, Whisper or Gemini Live on the Voice page |
| Keep talking | After "Jarvis", give more commands without the name; "stop" or "that's all" ends it |
| Quit by voice | "Close Jarvis", "quit Jarvis" |

A small card at the bottom of the screen shows what Jarvis heard and what it is doing. A browser dashboard at http://127.0.0.1:4300 shows the same live, and accepts typed commands.

## Requirements

- A Mac with Apple Silicon (M1 or later)
- Python 3.11
- Node.js 22
- Optional: a language model for chat, unknown sentences, research and video summaries (see step 4)
- Optional: `ffmpeg` and `yt-dlp` (`brew install ffmpeg yt-dlp`) for video notes

## Set up

**1. Jarvis core**

```bash
cd jarvis-core
python3 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"
```

**2. Speech-to-text (whisper.cpp)**

```bash
cd jarvis-core
git clone --depth 1 --branch v1.9.1 https://github.com/ggml-org/whisper.cpp.git
cd whisper.cpp
cmake -B build -DCMAKE_OSX_ARCHITECTURES=arm64 -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF
cmake --build build -j 4 --config Release --target whisper-cli whisper-server
sh ./models/download-ggml-model.sh base.en
```

Use the `cmake` from the virtual environment (it is arm64). If Homebrew lives in `/usr/local`, its `cmake` is x86_64 and builds without Metal.

**3. Gateway**

```bash
cd jarvis-gateway
npm ci --ignore-scripts
```

**4. Language model (optional)**

Set it up in the dashboard after the first start: open http://127.0.0.1:4300/#/models (the Models page).

1. **Add a provider.** Pick one from the list. Cloud: Anthropic Claude, OpenAI, Google Gemini, Groq, OpenRouter, Together AI, Mistral, DeepSeek, or any other OpenAI-compatible server. On this Mac: Ollama, LM Studio or a llama.cpp server.
2. **Paste its API key**, if it needs one. The key is encrypted (AES-256-GCM) in `~/Library/Application Support/Jarvis/secrets.enc`, and the encryption key lives in your login Keychain. The page never shows a saved key again, only its last four characters.
3. **Find models** lists what the provider offers you. **Test** sends one short request and shows how long the answer took.
4. **Choose a primary model** and up to 4 fallbacks. Jarvis tries them in order when one is down, busy or refuses the key. Temperature and the Ollama context size are set here too.

Changes apply to the next request. There is nothing to restart.

You can also set a model in your shell profile (`~/.zshrc`), never in the repository, then open a new terminal. It appears on the Models page as a read-only "(shell profile)" provider, and Jarvis uses it until you choose a primary model on the page. Only the gateway reads these variables; `scripts/dev.sh` removes the keys from core's environment.

| Provider | Settings |
| --- | --- |
| Gemini | `export GEMINI_API_KEY="..."` (key from aistudio.google.com/apikey) |
| Claude | `export ANTHROPIC_API_KEY="..."` (model defaults to `claude-opus-5-5`) |
| OpenAI | `export OPENAI_API_KEY="..."` and `export JARVIS_LLM_MODEL="gpt-5-mini"` |
| Ollama (local) | `export JARVIS_LLM_PROVIDER=ollama` and `export JARVIS_LLM_MODEL="llama3.2"` |
| Any OpenAI-compatible API (Groq, OpenRouter, Together, Mistral, DeepSeek, LM Studio, vLLM, llama.cpp) | `export JARVIS_LLM_PROVIDER=openai`, `JARVIS_LLM_BASE_URL="https://api.groq.com/openai/v1"`, `JARVIS_LLM_MODEL="..."`, `JARVIS_LLM_API_KEY="..."` |

With only a key set, the provider follows from it (Gemini first, then Claude, then OpenAI). `JARVIS_LLM_PROVIDER` (`gemini`, `anthropic`, `openai`, `ollama` or `none`) picks one explicitly, and `JARVIS_LLM_MODEL` overrides any default. A base URL must be `https` unless it is on this Mac (`localhost` or `127.0.0.1`), both here and on the Models page; a local server needs no key. If a setting is missing, the gateway says which and stops.

For Ollama: `brew install ollama`, then `ollama serve` (or the Ollama app) and `ollama pull llama3.2`. A model of 7B or more follows the tool list more reliably. Jarvis asks Ollama for a 16k-token context (change it on the Models page) and keeps the model loaded for 30 minutes. A model on this Mac (Ollama, or LM Studio and other servers at a local address) gets 60 s per command and 10 minutes per summary, because it may have to load first; cloud models get 15 s and 90 s. `JARVIS_PLAN_TIMEOUT_SECONDS` and `JARVIS_SUMMARY_TIMEOUT_SECONDS` raise those limits.

## Run

From the repository root:

```bash
scripts/dev.sh --verbose
```

This starts the gateway, then Jarvis. Say "Jarvis" and a command. Ctrl+C, "close Jarvis" or the card's X button stops both. Open http://127.0.0.1:4300 for the dashboard.

To start Jarvis core on its own (no gateway, so no language model, research or YouTube):

```bash
cd jarvis-core && source .venv/bin/activate
jarvis                 # wake word and right Option key
jarvis --no-wake       # right Option key only
jarvis --offline       # never use the language model
```

## macOS permissions

Grant these to the app you run Jarvis from (Terminal, iTerm or VS Code) in System Settings > Privacy & Security, then quit and reopen that app:

| Permission | Needed for |
| --- | --- |
| Microphone | Hearing you |
| Accessibility | The right Option key, and pressing Enter in Claude Code after your "yes" |
| Screen Recording | Notes from any video by listening to the Mac's sound |
| Automation (System Events, your browser, QuickTime) | Finding the video you are watching and bringing VS Code forward; macOS asks the first time |

## Your workspace

Jarvis reads and writes only inside `jarvis-core/workspace/`. Research notes go to `workspace/research/`, video notes to `workspace/videos/`. Deleting moves items to the Trash after a spoken yes.

To let Jarvis open more apps, add a line to `ALLOWED_APPS` in `jarvis-core/src/jarvis/config/__init__.py`, for example `"slack": "Slack",`. Terminal, Keychain Access, System Settings and similar apps are always refused.

## Tests

```bash
cd jarvis-core && source .venv/bin/activate && python -m pytest
cd jarvis-gateway && npm test
cd jarvis-core && python scripts/e2e_test.py      # spoken commands through the real pipeline
```

## Privacy

- Your voice is transcribed on your Mac by whisper.cpp.
- Sentences Jarvis understands by itself never leave your Mac.
- Other sentences, the last few exchanges, research topics and video transcripts go to the language model through the gateway. With a hosted provider they leave the Mac, under that provider's terms (on Gemini's free tier Google may use them to improve its products); with Ollama they stay on it. `jarvis --offline` turns this off.
- Video audio is transcribed locally; only the text is summarised by the language model.
- Nothing you say is written to disk except the notes you ask for.
- API keys entered on the Models page are stored encrypted on this Mac and are never sent to the browser.
