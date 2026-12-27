import { useCallback, useEffect, useRef, useState } from 'react';
import type { CoreEvent, Status } from '../types.ts';
import { addTurn, toTurn, type Turn } from './conversation.ts';

// Core settles back to its idle card without announcing it; the page does the same.
const SETTLE_MS = 4000;
const STATUS_EVERY_MS = 5000;

export type Link = 'connecting' | 'online' | 'offline';

export interface Jarvis {
  status: Status | null;
  /** Whether the page can reach the gateway at all. */
  link: Link;
  turns: Turn[];
  state: string;
  sending: boolean;
  send: (text: string) => Promise<void>;
  listen: () => Promise<void>;
}

async function postJson(path: string, body: object): Promise<{ ok: boolean; status: number; data: any }> {
  const response = await fetch(path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { ok: response.ok, status: response.status, data: await response.json().catch(() => ({})) };
}

/** Everything the page knows about Jarvis: status, the live state and the conversation. */
export function useJarvis(): Jarvis {
  const [status, setStatus] = useState<Status | null>(null);
  const [link, setLink] = useState<Link>('connecting');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [state, setState] = useState('idle');
  const [sending, setSending] = useState(false);
  const counter = useRef(0);
  const settle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const addEvent = useCallback((event: CoreEvent, live = true) => {
    const turn = toTurn(event, `${event.at}-${counter.current++}`);
    if (turn) setTurns((current) => addTurn(current, turn));
    if (!live) return;
    setState(event.state);
    clearTimeout(settle.current);
    if (event.state === 'done' || event.state === 'failed') {
      settle.current = setTimeout(() => setState('idle'), SETTLE_MS);
    }
  }, []);

  /** A failure the page itself noticed: shown in the conversation like one of Jarvis's. */
  const fail = useCallback((text: string) => addEvent({ at: Date.now(), state: 'failed', text }), [addEvent]);

  useEffect(() => {
    fetch('/history').then((r) => r.json())
      .then((events: CoreEvent[]) => events.forEach((e) => addEvent(e, false)))
      .catch(() => {});
  }, [addEvent]);

  useEffect(() => {
    const load = () => fetch('/status').then((r) => r.json())
      .then((s: Status) => { setStatus(s); setLink('online'); })
      .catch(() => { setStatus(null); setLink('offline'); });
    load();
    const timer = setInterval(load, STATUS_EVERY_MS);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout>;
    let closed = false;
    const connect = () => {
      socket = new WebSocket(`ws://${location.host}/live`);
      socket.onmessage = (message) => {
        const data = JSON.parse(message.data);
        if (data.type === 'state') addEvent(data);
      };
      socket.onclose = () => { if (!closed) retry = setTimeout(connect, 2000); };
    };
    connect();
    return () => { closed = true; clearTimeout(retry); socket?.close(); };
  }, [addEvent]);

  const send = useCallback(async (text: string) => {
    setSending(true);
    try {
      const { ok, data } = await postJson('/command', { text });
      if (!ok) fail(data.reply ?? 'Jarvis core refused that.');
    } catch {
      fail("The gateway didn't answer.");
    } finally {
      setSending(false);
    }
  }, [fail]);

  const listen = useCallback(async () => {
    try {
      const { ok, status: code } = await postJson('/listen', {});
      if (!ok) fail(code === 409 ? 'Jarvis is busy. Try again when it has finished.' : "Jarvis core isn't running.");
    } catch {
      fail("The gateway didn't answer.");
    }
  }, [fail]);

  return { status, link, turns, state, sending, send, listen };
}
