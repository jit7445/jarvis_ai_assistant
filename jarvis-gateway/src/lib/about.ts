import { useEffect, useState } from 'react';

export interface About {
  dataDir: string | null;
  port: number;
  /** Null while core is not running. */
  abilities: { tools: Record<string, { args: string[]; about: string }>; apps: string[] } | null;
}

export function useAbout(): { about: About | null; failed: boolean; reload: () => void } {
  const [about, setAbout] = useState<About | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    fetch('/api/about')
      .then((r) => (r.ok && r.headers.get('content-type')?.includes('json') ? r.json() : Promise.reject()))
      .then((a: About) => { if (live) setAbout(a); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [tick]);
  return { about, failed, reload: () => setTick((t) => t + 1) };
}
