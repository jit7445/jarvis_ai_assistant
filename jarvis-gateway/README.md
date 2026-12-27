# jarvis-gateway

The network side of Jarvis: the language model, Wikipedia, YouTube downloads and the browser dashboard. It binds to `127.0.0.1:4300` and is the only process allowed to use the internet. Everything that touches the Mac (and the policy gate) lives in `jarvis-core`.

## Setup

```bash
cd jarvis-gateway
npm ci --ignore-scripts      # exact versions from package-lock.json, no install scripts
npm test                     # all node:test suites
npm run lint                 # TypeScript check
```

The language model is chosen from your shell's environment (for example `~/.zshrc`); see step 4 of the main README. YouTube notes need `yt-dlp` on the PATH (`brew install yt-dlp`) or `YT_DLP` pointing at it.

Run it together with core from the repository root with `scripts/dev.sh`, which also creates the shared secret. Alone it refuses to start without `JARVIS_CORE_TOKEN`.

## Layout

| Path | Contents |
| --- | --- |
| `server.ts` | Entry: HTTP server on 127.0.0.1, `WS /live`, Vite in development |
| `server/app.ts` | Routes: core-only (`/plan`, `/research`, `/summarise`, `/youtube-audio`, `/events`) and dashboard (`/status`, `/history`, `/command`, `/listen`) |
| `server/security.ts` | Token, Host and Origin checks |
| `server/llm.ts` | The `LLM` interface, planner memory, tolerant JSON reading, summary prompts with untrusted text fenced |
| `server/providers/` | One file per provider (Gemini, Anthropic, OpenAI-compatible, Ollama) and `index.ts`, which builds a client from a connection and reads the shell-profile model. A new provider kind implements `LLM` and adds a case there |
| `server/providers/catalog.ts` | The presets that drive the Add provider gallery on the Models page. To support another OpenAI-compatible service, add one entry |
| `server/providers/discover.ts` | Lists the models a provider offers a key, for the model pickers |
| `server/models.ts` | `ModelService`: the providers, their keys, the primary model and its fallbacks, saved in `gateway-settings.json`. `ModelRouter`: the `LLM` the planner and summaries call, trying the primary and then each fallback |
| `server/routes/models.ts` | `/api/models` for the Models page. Every change needs this page's Origin; no route ever returns a key |
| `server/store/` | `files.ts` writes settings whole and readable by this user only; `secrets.ts` keeps API keys encrypted (AES-256-GCM) in `secrets.enc`, with its key in the login Keychain |
| `server/wiki.ts`, `server/youtube.ts` | Wikipedia (fixed host) and yt-dlp (`--ignore-config`, canonical URLs only) |
| `src/` | The React dashboard. `index.css` holds the design tokens (light and dark themes from one set of CSS variables, system fonts); `lib/` holds the logic (`useJarvis` for status, live events and commands, `conversation.ts`, `theme.ts`); `components/` the sidebar, presence (the reactor), conversation thread, composer and shared UI pieces; `pages/models/` the Models page |
| `test/` | `node --test` suites |
