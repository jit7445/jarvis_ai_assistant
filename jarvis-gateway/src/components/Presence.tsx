import type { Phase } from '../states.ts';
import { LOOK } from '../states.ts';

/** Jarvis's mark: a quiet reactor at rest, alive while listening or working. The colour follows
 * the same states as the on-screen card. */
export function Presence({ phase, size = 120 }: { phase: Phase; size?: number }) {
  const { color, spin } = LOOK[phase];
  const awake = phase !== 'idle';
  const small = size < 48;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} aria-hidden>
      <svg viewBox="0 0 100 100" className="h-full w-full overflow-visible" style={{ color }}>
        <defs>
          <radialGradient id={`core-${size}`} cx="50%" cy="45%" r="55%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity={awake ? 0.95 : 0.7} />
            <stop offset="45%" stopColor="currentColor" stopOpacity={awake ? 0.95 : 0.6} />
            <stop offset="100%" stopColor="currentColor" stopOpacity={0.15} />
          </radialGradient>
        </defs>
        {phase === 'listening' && !small && (
          <circle cx="50" cy="50" r="34" fill="none" stroke="currentColor" strokeWidth="1" className="presence-ripple" />
        )}
        <circle cx="50" cy="50" r="47" fill="none" stroke="var(--line-strong)" strokeWidth={small ? 4 : 1} />
        <g className={awake ? 'presence-spin' : ''} style={{ animationDuration: `${spin}s` }}>
          <circle cx="50" cy="50" r="47" fill="none" stroke="currentColor" strokeWidth={small ? 5 : 1.6}
                  strokeLinecap="round" strokeDasharray="46 250" opacity={awake ? 1 : 0.55} />
        </g>
        {!small && (
          <g className={awake ? 'presence-spin' : ''} style={{ animationDuration: `${spin * 1.6}s`, animationDirection: 'reverse' }}>
            <circle cx="50" cy="50" r="38" fill="none" stroke="currentColor" strokeWidth="2.5"
                    strokeDasharray="0.6 4.4" opacity={awake ? 0.55 : 0.28} />
          </g>
        )}
        <circle cx="50" cy="50" r={small ? 22 : 24} fill={`url(#core-${size})`}
                className={phase === 'listening' || phase === 'thinking' ? 'presence-breathe' : ''} />
      </svg>
    </div>
  );
}
