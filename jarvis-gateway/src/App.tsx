import type { ReactNode } from 'react';
import { ChevronDown, PlugZap, Power } from 'lucide-react';
import { Composer } from './components/Composer.tsx';
import { PageBoundary } from './components/PageBoundary.tsx';
import { Presence } from './components/Presence.tsx';
import { NavLinks, Sidebar, ThemeSwitch } from './components/Sidebar.tsx';
import { Thread } from './components/Thread.tsx';
import { HREF, type Page, usePage } from './lib/route.ts';
import { useTheme } from './lib/theme.ts';
import { IntegrationsPage } from './pages/IntegrationsPage.tsx';
import { ModelsPage } from './pages/models/ModelsPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { VoicePage } from './pages/VoicePage.tsx';
import { useJarvis } from './lib/useJarvis.ts';
import { LOOK, phaseOf } from './states.ts';

function Banner({ icon: Icon, title, children }: { icon: typeof Power; title: string; children: ReactNode }) {
  return (
    <div role="status" className="rise mx-auto mt-4 flex w-[calc(100%-2rem)] max-w-2xl items-start gap-3 rounded-xl border border-warn/30 bg-warn/10 px-4 py-3 text-[13.5px]">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
      <div><div className="font-medium text-fg">{title}</div><div className="mt-0.5 text-fg-muted">{children}</div></div>
    </div>
  );
}

const Code = ({ children }: { children: string }) => (
  <code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[12px] text-fg">{children}</code>
);

const TITLE: Record<Page, { title: string; hint: string }> = {
  assistant: { title: 'Assistant', hint: '' },
  models: { title: 'Models', hint: 'Pick the model Jarvis plans with. Keys are encrypted on this Mac.' },
  integrations: { title: 'Integrations', hint: 'What Jarvis can reach, and exactly how far each connection goes.' },
  voice: { title: 'Voice', hint: 'Hearing and speaking both run on this Mac. No audio leaves it.' },
  settings: { title: 'Settings', hint: 'How Jarvis looks, what it may do, and where it keeps things.' },
};

export default function App() {
  const jarvis = useJarvis();
  const [theme, setTheme] = useTheme();
  const page = usePage();
  const phase = phaseOf(jarvis.state, jarvis.sending);
  const look = LOOK[phase];
  const coreUp = Boolean(jarvis.status?.core?.ok);

  return (
    <div className="flex h-dvh text-fg">
      <Sidebar status={jarvis.status} link={jarvis.link} phase={phase} page={page} theme={theme} onTheme={setTheme} />

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-16 shrink-0 items-center justify-between gap-4 border-b border-line px-4 py-3 sm:px-7">
          <div className="flex items-center gap-2.5 md:hidden">
            <Presence phase={phase} size={24} />
            <nav className="flex gap-1" aria-label="Sections"><NavLinks page={page} compact /></nav>
          </div>
          <div className="hidden min-w-0 items-center gap-3 md:flex">
            <div className="min-w-0">
              <h1 className="text-[17px] font-semibold tracking-tight text-fg">{TITLE[page].title}</h1>
              {TITLE[page].hint && <p className="truncate text-[13px] text-fg-muted">{TITLE[page].hint}</p>}
            </div>
            {page === 'assistant' && (
              <span aria-live="polite" title={look.hint}
                    className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-semibold text-fg"
                    style={{ background: `color-mix(in srgb, ${look.color} 16%, transparent)` }}>
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: look.color }} />{look.title}
              </span>
            )}
          </div>
          <div className="flex items-center gap-3">
            {page === 'assistant' && (
              <a href={HREF.models} title="Change the model"
                 className="flex h-9 max-w-[300px] items-center gap-2 rounded-lg border border-line-strong bg-surface px-3 text-[13px] text-fg transition hover:border-accent/50">
                <span className="text-fg-muted">Model</span>
                <span className="truncate">{jarvis.status?.llm ?? 'None set up'}</span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
              </a>
            )}
            <div className="w-28 md:hidden"><ThemeSwitch theme={theme} onTheme={setTheme} labels={false} /></div>
          </div>
        </header>

        {jarvis.link === 'offline' && (
          <Banner icon={PlugZap} title="Can’t reach the gateway">
            This page is served by jarvis-gateway, which has stopped. Start Jarvis again with <Code>scripts/dev.sh</Code>.
          </Banner>
        )}
        {jarvis.link === 'online' && !coreUp && page === 'assistant' && (
          <Banner icon={Power} title="Jarvis core isn’t running">
            Voice and commands need it. Start both services from the repository root with <Code>scripts/dev.sh</Code>.
          </Banner>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto">
          <PageBoundary page={page}>
            {page === 'models' ? <ModelsPage />
              : page === 'integrations' ? <IntegrationsPage coreUp={coreUp} />
              : page === 'voice' ? <VoicePage status={jarvis.status} phase={phase} turns={jarvis.turns} onListen={jarvis.listen} />
              : page === 'settings' ? <SettingsPage theme={theme} onTheme={setTheme} status={jarvis.status} />
              : <Thread turns={jarvis.turns} phase={phase} onQuick={jarvis.send} disabled={!coreUp || jarvis.sending} />}
          </PageBoundary>
        </div>

        {page === 'assistant' && (
          <Composer onSend={jarvis.send} onListen={jarvis.listen} phase={phase} busy={jarvis.sending} coreUp={coreUp} />
        )}
      </main>
    </div>
  );
}
