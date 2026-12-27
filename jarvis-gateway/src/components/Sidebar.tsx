import { Boxes, MessageSquare, Mic, Monitor, Moon, Plug, SlidersHorizontal, Sun } from 'lucide-react';
import { HREF, type Page } from '../lib/route.ts';
import type { ThemeChoice } from '../lib/theme.ts';
import type { Link } from '../lib/useJarvis.ts';
import type { Phase } from '../states.ts';
import type { Status } from '../types.ts';
import { Presence } from './Presence.tsx';

type Tone = 'ok' | 'warn' | 'off';

const DOT: Record<Tone, string> = { ok: 'bg-ok', warn: 'bg-warn', off: 'bg-fg-subtle/60' };

function StatusRow({ label, value, tone }: { label: string; value: string; tone: Tone }) {
  return (
    <div className="flex items-center gap-2 py-1.5 text-[13px]">
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT[tone]}`} />
      <span className="text-fg-muted">{label}</span>
      <span className="ml-auto truncate text-fg" title={value}>{value}</span>
    </div>
  );
}

export function statusRows(status: Status | null, link: Link) {
  if (link !== 'online') {
    return [{ label: 'Gateway', value: link === 'connecting' ? 'Connecting' : 'Unreachable', tone: link === 'connecting' ? 'warn' : 'off' }] as const;
  }
  const core = status?.core;
  return [
    { label: 'Core', value: core?.ok ? 'Online' : 'Not running', tone: core?.ok ? 'ok' : 'off' },
    { label: 'Speech', value: core?.whisper === 'loaded' ? 'Whisper ready' : core ? 'Loads on demand' : 'Unavailable',
      tone: core?.whisper === 'loaded' ? 'ok' : core ? 'warn' : 'off' },
    { label: 'Model', value: status?.llm ?? 'None set up', tone: status?.llm ? 'ok' : 'off' },
  ] as const;
}

const THEMES: { value: ThemeChoice; label: string; icon: typeof Sun }[] = [
  { value: 'system', label: 'System', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
];

export function ThemeSwitch({ theme, onTheme, labels = true }: { theme: ThemeChoice; onTheme: (t: ThemeChoice) => void; labels?: boolean }) {
  return (
    <div role="radiogroup" aria-label="Theme" className="flex gap-0.5 rounded-[10px] bg-surface-2 p-1">
      {THEMES.map(({ value, label, icon: Icon }) => (
        <button key={value} role="radio" aria-checked={theme === value} title={label} onClick={() => onTheme(value)}
                className={`flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[7px] text-[12.5px] transition-colors ${
                  theme === value ? 'bg-surface font-medium text-fg shadow-soft' : 'text-fg-muted hover:text-fg'}`}>
          <Icon className="h-3.5 w-3.5" />
          <span className={labels ? '' : 'sr-only'}>{label}</span>
        </button>
      ))}
    </div>
  );
}

const NAV: { page: Page; label: string; icon: typeof Sun }[] = [
  { page: 'assistant', label: 'Assistant', icon: MessageSquare },
  { page: 'models', label: 'Models', icon: Boxes },
  { page: 'integrations', label: 'Integrations', icon: Plug },
  { page: 'voice', label: 'Voice', icon: Mic },
  { page: 'settings', label: 'Settings', icon: SlidersHorizontal },
];

export function NavLinks({ page, compact = false }: { page: Page; compact?: boolean }) {
  return (
    <>
      {NAV.map(({ page: target, label, icon: Icon }) => {
        const here = target === page;
        return (
          <a key={target} href={HREF[target]} aria-current={here ? 'page' : undefined}
             className={`flex items-center gap-2.5 rounded-lg px-2.5 text-[14px] transition-colors ${
               here ? 'bg-accent-soft font-semibold text-fg' : 'font-medium text-fg-muted hover:bg-surface-2/70 hover:text-fg'} ${compact ? 'h-9 w-9 justify-center px-0' : 'h-10'}`}>
            <Icon className={`h-[18px] w-[18px] ${here ? 'text-accent' : ''}`} />
            <span className={compact ? 'sr-only' : ''}>{label}</span>
          </a>
        );
      })}
    </>
  );
}

export function Sidebar({ status, link, phase, page, theme, onTheme }: {
  status: Status | null; link: Link; phase: Phase; page: Page; theme: ThemeChoice; onTheme: (t: ThemeChoice) => void;
}) {
  return (
    <aside className="hidden w-60 shrink-0 flex-col border-r border-line bg-surface/70 md:flex">
      <div className="flex items-center gap-2.5 px-5 pb-5 pt-6">
        <Presence phase={phase} size={26} />
        <div className="leading-tight">
          <div className="font-display text-[15px] font-semibold tracking-tight">Jarvis</div>
          <div className="text-[11.5px] text-fg-subtle">Voice assistant for your Mac</div>
        </div>
      </div>

      <nav className="space-y-0.5 px-3" aria-label="Sections">
        <NavLinks page={page} />
      </nav>

      <div className="mt-7 px-5">
        <section aria-label="Status">
          <h2 className="mb-1 text-[11px] font-medium uppercase tracking-[0.08em] text-fg-subtle">Status</h2>
          {statusRows(status, link).map((row) => row.label === 'Model'
            ? <a key={row.label} href={HREF.models} className="block rounded-md hover:bg-surface-2/60" title="Change the model"><StatusRow {...row} /></a>
            : <StatusRow key={row.label} {...row} />)}
        </section>
      </div>
      <div className="mt-auto px-3.5 pb-5">
        <ThemeSwitch theme={theme} onTheme={onTheme} />
      </div>
    </aside>
  );
}
