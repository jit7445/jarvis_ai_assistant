import { Fragment, useEffect, useRef } from 'react';
import { AppWindow, BookOpen, CircleAlert, Clapperboard, FileText, FolderOpen, FolderPlus, Keyboard, Mic } from 'lucide-react';
import { sameDay, type Turn } from '../lib/conversation.ts';
import { LOOK, type Phase } from '../states.ts';
import { Presence } from './Presence.tsx';

const QUICK = [
  { icon: FolderOpen, text: "What's in my workspace?" },
  { icon: FolderPlus, text: 'Create a folder called Research' },
  { icon: FileText, text: 'Make a note called ideas saying ship it' },
  { icon: BookOpen, text: 'Look up black holes and save me a note' },
  { icon: Clapperboard, text: 'Make notes from this video' },
  { icon: AppWindow, text: 'Search lofi music on YouTube' },
];

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const day = (at: number) => new Date(at).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });

function Empty({ phase, onQuick, disabled }: { phase: Phase; onQuick: (text: string) => void; disabled: boolean }) {
  return (
    <div className="rise mx-auto flex w-full max-w-2xl flex-col items-center px-4 pb-8 pt-[9vh] text-center">
      <Presence phase={phase} size={132} />
      <h1 className="mt-7 font-display text-[28px] font-semibold tracking-tight">What can I do for you?</h1>
      <p className="mt-2 max-w-md text-[15px] leading-relaxed text-fg-muted">
        Say “Jarvis” from anywhere on your Mac, hold the right ⌥ key, or type a command below.
      </p>
      <div className="mt-9 grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
        {QUICK.map(({ icon: Icon, text }) => (
          <button key={text} onClick={() => onQuick(text)} disabled={disabled}
                  className="group flex items-center gap-3 rounded-xl border border-line bg-surface/80 px-3.5 py-3 text-left text-[14px] text-fg shadow-soft backdrop-blur-sm transition hover:-translate-y-px hover:border-accent/40 hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0 disabled:hover:border-line">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent transition group-hover:bg-accent group-hover:text-accent-fg">
              <Icon className="h-4 w-4" />
            </span>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function YouLine({ turn }: { turn: Turn }) {
  const Via = turn.via === 'typed' ? Keyboard : Mic;
  return (
    <li className="rise flex justify-end">
      <div className="max-w-[85%]">
        <div className="rounded-2xl rounded-br-md bg-surface-2 px-4 py-2.5 text-[15px] leading-relaxed wrap-break-word">
          {turn.text}
        </div>
        <div className="mt-1 flex items-center justify-end gap-1.5 text-[11.5px] text-fg-subtle">
          <Via className="h-3 w-3" aria-label={turn.via === 'typed' ? 'Typed' : 'Spoken'} />
          <span className="font-mono">{time(turn.at)}</span>
        </div>
      </div>
    </li>
  );
}

const BADGE = {
  done: null,
  failed: { label: 'Not done', className: 'text-bad bg-bad/10', icon: CircleAlert },
  confirming: { label: 'Waiting for your yes or no', className: 'text-warn bg-warn/10', icon: Mic },
} as const;

function JarvisLine({ turn }: { turn: Turn }) {
  const badge = turn.status ? BADGE[turn.status] : null;
  return (
    <li className="rise flex gap-3">
      <div className="pt-0.5"><Presence phase={turn.status === 'failed' ? 'failed' : turn.status === 'confirming' ? 'confirming' : 'idle'} size={22} /></div>
      <div className="min-w-0 flex-1">
        <p className={`text-[15.5px] leading-relaxed wrap-break-word text-fg ${turn.status === 'confirming'
          ? 'rounded-xl border border-warn/35 bg-surface px-4 py-3 shadow-soft' : ''}`}>{turn.text}</p>
        <div className="mt-1.5 flex items-center gap-2 text-[11.5px] text-fg-subtle">
          {badge && (
            <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${badge.className}`}>
              <badge.icon className="h-3 w-3" />{badge.label}
            </span>
          )}
          <span className="font-mono">{time(turn.at)}</span>
        </div>
      </div>
    </li>
  );
}

function Working({ phase }: { phase: Phase }) {
  return (
    <li className="rise flex items-center gap-3" aria-live="polite">
      <Presence phase={phase} size={22} />
      <span className="text-[14px] text-fg-muted">{LOOK[phase].title}</span>
      <span className="flex gap-1 text-fg-subtle" aria-hidden>
        <span className="dot-1">●</span><span className="dot-2">●</span><span className="dot-3">●</span>
      </span>
    </li>
  );
}

export function Thread({ turns, phase, onQuick, disabled }: {
  turns: Turn[]; phase: Phase; onQuick: (text: string) => void; disabled: boolean;
}) {
  const end = useRef<HTMLLIElement>(null);
  const pending = phase === 'thinking' || phase === 'listening';
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [turns.length, pending]);

  if (turns.length === 0 && !pending) return <Empty phase={phase} onQuick={onQuick} disabled={disabled} />;

  const look = LOOK[phase];
  return (
    <>
    <section aria-label="Jarvis state" className="flex flex-col items-center gap-3 px-6 pb-2 pt-8 text-center">
      <Presence phase={phase} size={104} />
      <div>
        <div className="text-[15px] font-semibold">{look.title}</div>
        <div className="text-[13px] text-fg-muted">{look.hint}</div>
      </div>
    </section>
    <ol className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6 sm:px-7" aria-label="Conversation">
      {turns.map((turn, i) => (
        <Fragment key={turn.id}>
          {(i === 0 || !sameDay(turns[i - 1].at, turn.at)) && (
            <li className="flex items-center gap-3 text-[11.5px] text-fg-subtle" aria-hidden>
              <span className="h-px flex-1 bg-line" />{day(turn.at)}<span className="h-px flex-1 bg-line" />
            </li>
          )}
          {turn.role === 'you' ? <YouLine turn={turn} /> : <JarvisLine turn={turn} />}
        </Fragment>
      ))}
      {pending && <Working phase={phase} />}
      <li ref={end} aria-hidden />
    </ol>
    </>
  );
}
