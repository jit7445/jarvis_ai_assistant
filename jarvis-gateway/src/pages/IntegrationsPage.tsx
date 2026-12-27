import type { ReactNode } from 'react';
import { useMemo, useState } from 'react';
import { AppWindow, Globe, BookOpen, Check, Clapperboard, Code2, FolderOpen, MessageCircle, Search, Send, Users, X,
         CalendarDays } from 'lucide-react';
import { Badge, Button, Notice } from '../components/ui.tsx';
import { type About, useAbout } from '../lib/about.ts';

type Icon = typeof Check;

interface Built { prefix: string; name: string; kind: string; icon: Icon; cannot: string }

// Grouped by the registry's own prefixes, so a new core action shows up here without a change.
const BUILT_IN: Built[] = [
  { prefix: 'fs', name: 'Notes and folders', kind: 'Your Jarvis workspace', icon: FolderOpen,
    cannot: 'Works only inside the workspace folder. Deleting always asks first.' },
  { prefix: 'app', name: 'Apps', kind: 'This Mac', icon: AppWindow,
    cannot: 'Only apps on your allow list. Terminal and system tools are refused.' },
  { prefix: 'browser', name: 'Chrome', kind: 'Websites, videos and reels, in your browser', icon: Globe,
    cannot: 'Opens only listed sites. Plays only YouTube. Types and presses keys only in Chrome or Safari.' },
  { prefix: 'web', name: 'Web research', kind: 'Wikipedia, through the gateway', icon: BookOpen,
    cannot: 'Reads Wikipedia only. Does not sign in to sites or fill in forms.' },
  { prefix: 'video', name: 'Video notes', kind: 'Transcribed on this Mac', icon: Clapperboard,
    cannot: 'Reads media files in your home folder, never changes them.' },
  { prefix: 'code', name: 'VS Code and Claude Code', kind: 'Your git repositories', icon: Code2,
    cannot: 'Prompts are filled in, then wait for your spoken yes.' },
];

interface Planned { name: string; kind: string; icon: Icon; can: string; cannot: string; setup: string }

const PLANNED: Planned[] = [
  { name: 'Google Calendar and Gmail', kind: 'OAuth', icon: CalendarDays,
    can: 'Read your calendar and draft email for you to send.', cannot: 'Would send nothing without your confirmation.',
    setup: 'Will need your own Google OAuth client' },
  { name: 'WhatsApp', kind: 'Click to chat', icon: MessageCircle,
    can: 'Open WhatsApp with the message filled in. You press send.', cannot: 'Cannot read chats or send on its own.',
    setup: 'No sign-in needed' },
  { name: 'Telegram', kind: 'Your own bot', icon: Send,
    can: 'Talk to Jarvis from your phone through a bot.', cannot: 'A bot cannot read your chats or message as you.',
    setup: 'Will need a bot token from BotFather' },
  { name: 'Discord', kind: 'Your own bot', icon: Users,
    can: 'Post and reply in servers where you added the bot.', cannot: 'A bot cannot act as your user account.',
    setup: 'Will need a bot token' },
];

const FILTERS = ['All', 'Available now', 'Planned'] as const;
type Filter = (typeof FILTERS)[number];

function actionsOf(about: About | null, prefix: string): string[] {
  const tools = about?.abilities?.tools ?? {};
  const apps = about?.abilities?.apps.join(', ') ?? '';
  return Object.entries(tools)
    .filter(([name]) => name.startsWith(`${prefix}.`))
    .map(([, t]) => t.about.split('. ')[0].replace('{apps}', apps).replace(/\.$/, ''));
}

function Mark({ icon: Icon }: { icon: Icon }) {
  return (
    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[9px] bg-accent-soft text-accent" aria-hidden>
      <Icon className="h-[18px] w-[18px]" />
    </span>
  );
}

function Card({ icon, name, kind, badge, children, footer }: {
  icon: Icon; name: string; kind: string; badge: ReactNode; children: ReactNode; footer: string;
}) {
  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4 shadow-soft">
      <div className="flex items-center gap-3">
        <Mark icon={icon} />
        <div className="min-w-0 flex-1">
          <h3 className="text-[14px] font-semibold">{name}</h3>
          <p className="text-[12px] text-fg-muted">{kind}</p>
        </div>
        {badge}
      </div>
      <div className="space-y-1.5 text-[13px]">{children}</div>
      <p className="mt-auto border-t border-line pt-3 text-[12px] text-fg-muted">{footer}</p>
    </article>
  );
}

const Can = ({ children }: { children: ReactNode }) => (
  <div className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-ok" aria-hidden /><span>{children}</span></div>
);
const Cannot = ({ children }: { children: ReactNode }) => (
  <div className="flex gap-2 text-fg-muted"><X className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><span>{children}</span></div>
);

export function IntegrationsPage({ coreUp }: { coreUp: boolean }) {
  const { about, failed, reload } = useAbout();
  const [filter, setFilter] = useState<Filter>('All');
  const [query, setQuery] = useState('');
  const match = (name: string) => name.toLowerCase().includes(query.trim().toLowerCase());

  const built = useMemo(() => BUILT_IN.map((b) => ({ ...b, actions: actionsOf(about, b.prefix) })), [about]);
  const known = Boolean(about?.abilities);
  const showBuilt = filter !== 'Planned' ? built.filter((b) => match(b.name)) : [];
  const showPlanned = filter !== 'Available now' ? PLANNED.filter((p) => match(p.name)) : [];

  return (
    <div className="w-full max-w-6xl space-y-6 px-4 py-6 sm:px-7">
      <div className="flex flex-wrap items-center gap-3">
        <div role="radiogroup" aria-label="Filter" className="flex gap-0.5 rounded-[10px] bg-surface-2 p-1">
          {FILTERS.map((f) => (
            <button key={f} role="radio" aria-checked={filter === f} onClick={() => setFilter(f)}
                    className={`h-8 rounded-[7px] px-3.5 text-[13px] transition-colors ${
                      filter === f ? 'bg-surface font-semibold text-fg shadow-soft' : 'text-fg-muted hover:text-fg'}`}>
              {f}
            </button>
          ))}
        </div>
        <label className="relative ml-auto">
          <span className="sr-only">Search integrations</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search"
                 className="h-10 w-56 rounded-lg border border-line-strong bg-surface pl-9 pr-3 text-[13.5px] text-fg outline-none placeholder:text-fg-subtle focus:border-accent/70 focus:ring-4 focus:ring-accent-soft" />
        </label>
      </div>

      {(failed || (about && !known)) && (
        <div className="flex flex-wrap items-center gap-3">
          <Notice tone="bad">{failed ? 'Could not load what Jarvis can do.' : coreUp
            ? 'Jarvis core did not answer, so its actions are not listed.'
            : 'Jarvis core is not running, so its actions are not listed.'}</Notice>
          <Button onClick={reload}>Try again</Button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 2xl:grid-cols-3">
        {showBuilt.map((b) => (
          <Card key={b.prefix} icon={b.icon} name={b.name} kind={b.kind}
                badge={known ? <Badge tone="ok">Built in</Badge> : <Badge>Core off</Badge>}
                footer={known ? `${b.actions.length} ${b.actions.length === 1 ? 'action' : 'actions'}, checked by the local policy` : 'Start Jarvis core to see its actions'}>
            {b.actions.slice(0, 4).map((a) => <Can key={a}>{a}</Can>)}
            {b.actions.length > 4 && <p className="pl-6 text-[12px] text-fg-muted">and {b.actions.length - 4} more</p>}
            <Cannot>{b.cannot}</Cannot>
          </Card>
        ))}
        {showPlanned.map((p) => (
          <Card key={p.name} icon={p.icon} name={p.name} kind={p.kind} badge={<Badge>Planned</Badge>} footer={p.setup}>
            <Can>{p.can}</Can>
            <Cannot>{p.cannot}</Cannot>
          </Card>
        ))}
      </div>
      {showBuilt.length + showPlanned.length === 0 && (
        <p className="text-[13.5px] text-fg-muted">Nothing matches “{query}”.</p>
      )}
    </div>
  );
}
