import { useEffect, useState } from 'react';

export type DictationEngine = 'apple' | 'whisper' | 'gemini' | 'model';

/** GET and PUT /api/dictation. */
export interface Dictation {
  engine: DictationEngine;
  geminiModel: string;
  /** Whether a Gemini key is saved; the key itself is never sent. */
  geminiKey: boolean;
}

const STALE = 'The gateway running now is older than this page. Restart Jarvis with scripts/dev.sh.';

async function request(init?: RequestInit): Promise<Dictation> {
  let response: Response;
  try {
    response = await fetch('/api/dictation', init);
  } catch {
    throw new Error("The gateway didn't answer. Is Jarvis running?");
  }
  if (response.status === 404 || !(response.headers.get('content-type') ?? '').includes('application/json')) {
    throw new Error(STALE);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? 'That did not work.');
  return data as Dictation;
}

export const saveDictation = (choice: { engine: DictationEngine; geminiModel: string }) =>
  request({ method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(choice) });

export function useDictation(): { dictation: Dictation | null; error: string; reload: () => void; set: (d: Dictation) => void } {
  const [dictation, set] = useState<Dictation | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setError('');
    request()
      .then((d) => { if (live) set(d); })
      .catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [tick]);
  return { dictation, error, reload: () => setTick((t) => t + 1), set };
}
