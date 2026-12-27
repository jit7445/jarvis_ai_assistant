import type { CoreEvent } from '../types.ts';

export type TurnStatus = 'done' | 'failed' | 'confirming';

export interface Turn {
  id: string;
  role: 'you' | 'jarvis';
  text: string;
  at: number;
  /** How you said it: aloud or typed in the page. */
  via?: 'voice' | 'typed';
  status?: TurnStatus;
}

export const MAX_TURNS = 200;

/** The conversation line an event from core adds, if any. Listening and working states only
 * change how the page looks; they are not part of the conversation. */
export function toTurn(event: CoreEvent, id: string): Turn | null {
  const base = { id, text: event.text, at: event.at };
  switch (event.state) {
    case 'heard': return { ...base, role: 'you', via: 'voice' };
    case 'typed': return { ...base, role: 'you', via: 'typed' };
    case 'done': case 'failed': case 'confirming':
      return { ...base, role: 'jarvis', status: event.state };
    default: return null;
  }
}

/** The gateway records a typed command as "typed" and core then reports the same words as
 * "heard"; keep only the first so a typed line does not appear twice. */
export function addTurn(turns: Turn[], turn: Turn): Turn[] {
  const last = turns.at(-1);
  if (turn.role === 'you' && last?.role === 'you' && last.text === turn.text && turn.at - last.at < 5000) {
    return turns;
  }
  return [...turns, turn].slice(-MAX_TURNS);
}

export function sameDay(a: number, b: number): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString();
}
