/** One state change from jarvis-core, relayed by the gateway. */
export interface CoreEvent {
  at: number;
  state: string;
  text: string;
}

/** How this core run hears and speaks. Older cores send none. */
export interface VoiceSetup {
  wake: boolean;
  hotkey: boolean;
  mute: boolean;
  voice: string;
  whisper: string;
}

/** GET /status from the gateway. */
export interface Status {
  core: { ok: boolean; whisper: string; voice?: VoiceSetup } | null;
  llm: string | null;
}
