import { Badge } from '../components/ui.tsx';
import { ThemeSwitch } from '../components/Sidebar.tsx';
import { useAbout } from '../lib/about.ts';
import type { ThemeChoice } from '../lib/theme.ts';
import type { Status } from '../types.ts';
import { Row, Section, Value } from './VoicePage.tsx';

export function SettingsPage({ theme, onTheme, status }: {
  theme: ThemeChoice; onTheme: (t: ThemeChoice) => void; status: Status | null;
}) {
  const { about } = useAbout();
  const apps = about?.abilities?.apps;

  return (
    <div className="w-full max-w-3xl space-y-5 px-4 py-6 sm:px-7">
      <Section title="Appearance">
        <Row label="Theme" help="System follows your Mac.">
          <div className="w-64"><ThemeSwitch theme={theme} onTheme={onTheme} /></div>
        </Row>
      </Section>

      <Section title="Safety">
        <Row label="Ask before changing anything" help="Deleting and sending prompts to Claude Code always wait for your yes.">
          <Badge tone="ok">Always on</Badge>
        </Row>
        <Row label="No shell commands" help="The model only proposes actions from core’s list. Core checks each one before it runs.">
          <Badge tone="ok">Always on</Badge>
        </Row>
        <Row label="Apps Jarvis may open" help="Edit ALLOWED_APPS in jarvis-core’s config to change the list.">
          {apps ? <Value>{apps.join(', ')}</Value> : <Badge>Core off</Badge>}
        </Row>
      </Section>

      <Section title="Privacy and data">
        <Row label="Data folder" help="Model settings and encrypted keys.">
          {about?.dataDir ? <Value>{about.dataDir}</Value> : <Badge>Unknown</Badge>}
        </Row>
        <Row label="API keys" help="Encrypted with AES-256-GCM. The master key lives in your login Keychain.">
          <Value>Keychain: Jarvis</Value>
        </Row>
        <Row label="Conversation" help="Kept in the gateway’s memory only, and gone when it stops." />
      </Section>

      <Section title="Connections">
        <Row label="Dashboard" help="Only this Mac can open it.">
          <Value>{location.host}</Value>
        </Row>
        <Row label="Core" help="Offline engine. Talks only to the gateway, with a token that changes every run.">
          {status?.core?.ok ? <Badge tone="ok">Running</Badge> : <Badge>Not running</Badge>}
        </Row>
      </Section>
    </div>
  );
}
