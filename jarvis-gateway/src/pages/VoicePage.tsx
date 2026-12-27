import type { ReactNode } from 'react';
import { Mic } from 'lucide-react';
import { Badge, Button } from '../components/ui.tsx';
import type { Turn } from '../lib/conversation.ts';
import { LOOK, type Phase } from '../states.ts';
import type { Status } from '../types.ts';

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-surface shadow-soft">
      <h2 className="border-b border-line px-5 py-3.5 text-[14px] font-semibold">{title}</h2>
      <div className="divide-y divide-line">{children}</div>
    </section>
  );
}

export function Row({ label, help, children }: { label: string; help?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5">
      <div className="min-w-0 flex-[1_1_240px]">
        <div className="text-[14px] font-medium">{label}</div>
        {help && <div className="text-[13px] text-fg-muted">{help}</div>}
      </div>
      {children}
    </div>
  );
}

export const Value = ({ children }: { children: ReactNode }) => (
  <span className="max-w-full rounded-md bg-surface-2 px-2.5 py-1 font-mono text-[12.5px] [overflow-wrap:anywhere]">{children}</span>
);

const onOff = (on: boolean | undefined) =>
  on === undefined ? <Badge>Unknown</Badge> : on ? <Badge tone="ok">On</Badge> : <Badge>Off</Badge>;

export function VoicePage({ status, phase, turns, onListen }: {
  status: Status | null; phase: Phase; turns: Turn[]; onListen: () => void;
}) {
  const core = status?.core;
  const voice = core?.voice;
  const heard = [...turns].reverse().find((t) => t.role === 'you' && t.via === 'voice');
  const listening = phase === 'listening';

  return (
    <div className="w-full max-w-6xl space-y-5 px-4 py-6 sm:px-7">
      <p className="max-w-3xl text-[13.5px] text-fg-muted">
        {core
          ? <>These are read from the running core. Change them with the <code className="font-mono text-fg">jarvis</code> command’s
              options (<code className="font-mono text-fg">--no-wake</code>, <code className="font-mono text-fg">--mute</code>) or
              in <code className="font-mono text-fg">jarvis-core/src/jarvis/config</code>.</>
          : 'Jarvis core is not running, so its voice settings are unknown. Start it with scripts/dev.sh.'}
      </p>
      {core && !voice && (
        <p className="text-[13px] text-warn">This core is older than the page and does not report its voice settings. Restart it.</p>
      )}

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <Section title="Listening">
          <Row label="Wake word" help="Listens for “Jarvis” while it runs.">{onOff(voice?.wake)}</Row>
          <Row label="Hold to talk" help={voice && !voice.hotkey
            ? 'Needs Accessibility permission for your terminal in System Settings.'
            : 'Hold the right Option key, speak, and let go.'}>
            {voice ? (voice.hotkey ? <Badge tone="ok">Right ⌥</Badge> : <Badge tone="warn">No permission</Badge>) : onOff(undefined)}
          </Row>
        </Section>

        <Section title="Speech recognition">
          <Row label="Whisper model" help={core?.whisper === 'loaded' ? 'Loaded and ready.' : 'Loads on the first request.'}>
            {voice ? <Value>{voice.whisper}</Value> : onOff(undefined)}
          </Row>
          <div className="space-y-3 px-5 py-4">
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="primary" onClick={onListen} disabled={!core?.ok || listening}>
                <Mic className="h-3.5 w-3.5" />{listening ? 'Listening…' : 'Test the mic'}
              </Button>
              <span className="text-[13px] text-fg-muted">Say a command and see what Jarvis heard. It runs like any other.</span>
            </div>
            <p className="text-[13px]"><span className="text-fg-muted">Heard: </span>{heard ? `“${heard.text}”` : 'nothing yet'}</p>
          </div>
        </Section>

        <Section title="Spoken replies">
          <Row label="Speak replies" help="Reads answers aloud with the macOS voice.">{voice ? onOff(!voice.mute) : onOff(undefined)}</Row>
          <Row label="Voice">{voice ? <Value>{voice.voice}</Value> : onOff(undefined)}</Row>
        </Section>

        <Section title="On screen">
          <Row label="States" help="The overlay and this page use the same colours.">
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(LOOK) as Phase[]).map((p) => (
                <span key={p} className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-[12px]">
                  <span className="h-2 w-2 rounded-full" style={{ background: LOOK[p].color }} aria-hidden />{LOOK[p].title}
                </span>
              ))}
            </div>
          </Row>
        </Section>
      </div>
    </div>
  );
}
