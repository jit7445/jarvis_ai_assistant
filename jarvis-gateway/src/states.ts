/** How each core state looks on the dashboard; colours match the on-screen card. */
export type Phase = 'idle' | 'listening' | 'thinking' | 'confirming' | 'done' | 'failed';

export interface PhaseLook {
  title: string;
  hint: string;
  color: string;
  /** Seconds per turn of the reactor ring. */
  spin: number;
}

export const LOOK: Record<Phase, PhaseLook> = {
  idle:       { title: 'Ready',      hint: 'Say “Jarvis”, hold right ⌥, or type below', color: '#4cb8f2', spin: 24 },
  listening:  { title: 'Listening',  hint: 'Go ahead, I’m listening',                  color: '#40d1ff', spin: 6 },
  thinking:   { title: 'Working',    hint: 'Understanding and acting on it',           color: '#7c9cff', spin: 1.8 },
  confirming: { title: 'Confirm?',   hint: 'Answer yes or no out loud',                color: '#ffbd47', spin: 12 },
  done:       { title: 'Done',       hint: 'Say “Jarvis” for the next one',            color: '#3fd9a8', spin: 16 },
  failed:     { title: 'Not done',   hint: 'Nothing was changed',                      color: '#ff616b', spin: 16 },
};

export function phaseOf(state: string | undefined, sending: boolean): Phase {
  if (sending) return 'thinking';
  switch (state) {
    case 'listening': return 'listening';
    case 'thinking': case 'heard': case 'typed': return 'thinking';
    case 'confirming': return 'confirming';
    case 'done': return 'done';
    case 'failed': return 'failed';
    default: return 'idle';
  }
}
