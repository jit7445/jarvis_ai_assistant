import { useEffect, useState } from 'react';

export type SpeechEngine = 'whisper' | 'apple' | 'model';

export interface SpeechProvider {
  id: string;
  label: string;
  kind: 'gemini' | 'openai';
}

/** GET and PUT /api/speech. */
export interface Speech {
  engine: SpeechEngine;
  providerId: string | null;
  model: string;
  providers: SpeechProvider[];
}

export type SpeechChoice = Pick<Speech, 'engine' | 'providerId' | 'model'>;

const STALE = 'The gateway running now is older than this page. Restart Jarvis with scripts/dev.sh.';

async function request(init?: RequestInit): Promise<Speech> {
  let response: Response;
  try {
    response = await fetch('/api/speech', init);
  } catch {
    throw new Error("The gateway didn't answer. Is Jarvis running?");
  }
  if (response.status === 404 || !(response.headers.get('content-type') ?? '').includes('application/json')) {
    throw new Error(STALE);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? 'That did not work.');
  return data as Speech;
}

export const saveSpeech = (choice: SpeechChoice) =>
  request({ method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(choice) });

export function useSpeech(): { speech: Speech | null; error: string; reload: () => void; set: (s: Speech) => void } {
  const [speech, set] = useState<Speech | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setError('');
    request()
      .then((s) => { if (live) set(s); })
      .catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [tick]);
  return { speech, error, reload: () => setTick((t) => t + 1), set };
}
