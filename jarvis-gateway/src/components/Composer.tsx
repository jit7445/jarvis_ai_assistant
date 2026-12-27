import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Mic } from 'lucide-react';
import type { Phase } from '../states.ts';

export function Composer({ onSend, onListen, phase, busy, coreUp }: {
  onSend: (text: string) => void; onListen: () => void; phase: Phase; busy: boolean; coreUp: boolean;
}) {
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const listening = phase === 'listening';
  const canSend = coreUp && !busy && text.trim().length > 0;

  useEffect(() => {
    const focus = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', focus);
    return () => window.removeEventListener('keydown', focus);
  }, []);

  const submit = () => {
    if (!canSend) return;
    onSend(text.trim());
    setText('');
  };

  return (
    <div className="border-t border-line px-4 pb-5 pt-4 sm:px-7">
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}
            className="mx-auto flex max-w-3xl items-center gap-2 rounded-2xl border border-line-strong bg-surface p-1.5 pl-4 shadow-soft transition focus-within:border-accent/60 focus-within:ring-4 focus-within:ring-accent-soft">
        <input ref={input} value={text} onChange={(e) => setText(e.target.value)}
               onKeyDown={(e) => { if (e.key === 'Escape') input.current?.blur(); }}
               placeholder={coreUp ? 'Ask Jarvis, or press / to type' : 'Jarvis core is not running'}
               disabled={!coreUp} maxLength={2000} aria-label="Message Jarvis"
               className="min-h-10 min-w-0 flex-1 bg-transparent py-2 text-[15px] text-fg outline-none placeholder:text-fg-subtle disabled:cursor-not-allowed" />
        <button type="submit" disabled={!canSend} aria-label="Send"
                className="grid h-11 w-11 shrink-0 place-items-center rounded-[10px] border border-line-strong text-fg-muted transition hover:text-fg disabled:cursor-not-allowed disabled:opacity-45">
          <ArrowRight className="h-[18px] w-[18px]" />
        </button>
        <button type="button" onClick={onListen} disabled={!coreUp || busy || listening}
                aria-label={listening ? 'Listening' : 'Talk to Jarvis'} title="Talk to Jarvis"
                className="relative grid h-11 w-11 shrink-0 place-items-center rounded-[10px] bg-accent text-accent-fg transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45">
          {listening && <span className="presence-ripple absolute inset-0 rounded-[10px] bg-accent" aria-hidden />}
          <Mic className="relative h-[18px] w-[18px]" />
        </button>
      </form>
      <p className="mx-auto mt-2 hidden max-w-3xl text-[12px] text-fg-muted sm:block">
        Say “Jarvis”, hold <kbd className="rounded border border-line bg-surface px-1 font-mono text-[11px]">right ⌥</kbd> or use the mic.
        Typed and spoken requests pass the same policy check.
      </p>
    </div>
  );
}
