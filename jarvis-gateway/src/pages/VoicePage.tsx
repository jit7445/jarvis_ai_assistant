import { type ReactNode, useEffect, useState } from 'react';
import { Mic } from 'lucide-react';
import { Badge, Button, Field, Input, Notice, Select } from '../components/ui.tsx';
import { type DictationEngine, saveDictation, useDictation } from '../lib/dictation.ts';
import type { Turn } from '../lib/conversation.ts';
import { type SpeechEngine, saveSpeech, useSpeech } from '../lib/speech.ts';
import { LOOK, type Phase } from '../states.ts';
import type { Status, VoiceSetup } from '../types.ts';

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

const ENGINES: { id: DictationEngine; title: string; about: string }[] = [
  { id: 'apple', title: 'Apple, on this Mac', about: 'Free and private. Asks for Speech Recognition permission the first time.' },
  { id: 'whisper', title: 'Whisper, on this Mac', about: 'Free and private. Already running.' },
  { id: 'gemini', title: 'Gemini Live', about: 'Cloud, uses your Gemini key. Audio is sent to Google while you dictate.' },
  { id: 'model', title: 'A model', about: 'The model chosen above for commands, such as Groq Whisper. Audio is sent to it while you dictate.' },
];

const Phrase = ({ children }: { children: string }) => (
  <span className="rounded-full bg-surface-2 px-2.5 py-1 text-[12px]">“{children}”</span>
);

function ChoiceCard({ name, value, checked, onChange, title, badge, about, warn, disabled }: {
  name: string; value: string; checked: boolean; onChange: () => void;
  title: string; badge?: boolean; about: string; warn?: ReactNode; disabled?: boolean;
}) {
  return (
    <label className="relative flex cursor-pointer flex-col gap-1 rounded-xl border border-line p-3.5 transition hover:bg-surface-2 has-[:checked]:border-accent has-[:checked]:bg-accent-soft has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-accent-soft has-[:disabled]:cursor-default has-[:disabled]:opacity-60">
      <input type="radio" name={name} value={value} checked={checked} disabled={disabled}
             onChange={onChange} className="sr-only" />
      <span className="flex flex-wrap items-center gap-2 text-[13.5px] font-medium">
        {title}{badge && <Badge>Default</Badge>}
      </span>
      <span className="text-[12.5px] text-fg-muted">{about}</span>
      {warn && <span className="text-[12.5px] text-warn">{warn}</span>}
    </label>
  );
}

function LiveTyping({ voice }: { voice: VoiceSetup | undefined }) {
  const { dictation, error, reload, set } = useDictation();
  const [engine, setEngine] = useState<DictationEngine>('whisper');
  const [geminiModel, setGeminiModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  useEffect(() => {
    if (!dictation) return;
    setEngine(dictation.engine);
    setGeminiModel(dictation.geminiModel);
  }, [dictation]);

  const dirty = !!dictation && (engine !== dictation.engine || (engine === 'gemini' && geminiModel.trim() !== dictation.geminiModel));

  const save = async () => {
    setBusy(true);
    setNote(null);
    try {
      set(await saveDictation({ engine, geminiModel: geminiModel.trim() }));
      setNote({ tone: 'ok', text: 'Saved.' });
    } catch (e) {
      setNote({ tone: 'bad', text: e instanceof Error ? e.message : 'That did not work.' });
    } finally {
      setBusy(false);
    }
  };

  const warning = (id: DictationEngine): ReactNode =>
    id === 'apple' && voice?.appleDictation === false
      ? <>Not installed. Run <code className="font-mono">jarvis-core/dictation-helper/build.sh</code></>
      : id === 'gemini' && dictation && !dictation.geminiKey
        ? <>Needs a Gemini key: add one on the <a href="#/models" className="text-accent hover:underline">Models page</a></>
        : null;

  return (
    <Section title="Live typing">
      <p className="px-5 py-3.5 text-[13px] text-fg-muted">
        Say “start typing” and Jarvis types into Chrome as you speak. Say “stop typing” to finish.
      </p>
      <div className="space-y-4 px-5 py-4">
        {error ? (
          <div className="flex flex-wrap items-center gap-3"><Notice tone="bad">{error}</Notice><Button onClick={reload}>Try again</Button></div>
        ) : (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (dirty) save(); }}>
            <fieldset disabled={!dictation} className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-4">
              <legend className="sr-only">Engine</legend>
              {ENGINES.map((o) => {
                const warn = warning(o.id);
                return (
                  <ChoiceCard key={o.id} name="dictation-engine" value={o.id} checked={engine === o.id}
                              onChange={() => { setEngine(o.id); setNote(null); }}
                              title={o.title} badge={o.id === 'whisper'} about={o.about} warn={warn} />
                );
              })}
            </fieldset>
            {engine === 'gemini' && (
              <div className="max-w-sm">
                <Field label="Live model">
                  {(id) => <Input id={id} value={geminiModel} onChange={(e) => { setGeminiModel(e.target.value); setNote(null); }}
                                  spellCheck={false} required className="font-mono" />}
                </Field>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-end gap-3">
              {note && <div className="mr-auto"><Notice tone={note.tone}>{note.text}</Notice></div>}
              <Button type="submit" variant="primary" disabled={!dirty} busy={busy}>Save</Button>
            </div>
          </form>
        )}
      </div>
      <Row label="Start">
        <div className="flex flex-wrap gap-1.5"><Phrase>start typing</Phrase><Phrase>type what I say</Phrase><Phrase>dictate</Phrase></div>
      </Row>
      <Row label="Stop">
        <div className="flex flex-wrap gap-1.5"><Phrase>stop typing</Phrase><Phrase>stop dictation</Phrase></div>
      </Row>
    </Section>
  );
}

const HEARD_BY: { id: SpeechEngine; title: string; about: string }[] = [
  { id: 'whisper', title: 'Whisper, on this Mac', about: 'Free and private.' },
  { id: 'apple', title: 'Apple, on this Mac', about: 'Free and private.' },
  { id: 'model', title: 'A model', about: 'Gemini or an OpenAI-compatible model from the Models page.' },
];

const MODEL_HINT = { gemini: 'gemini-3.5-transcribe', openai: 'whisper-1 or whisper-large-v3' };

function HeardBy({ voice }: { voice: VoiceSetup | undefined }) {
  const { speech, error, reload, set } = useSpeech();
  const [engine, setEngine] = useState<SpeechEngine>('whisper');
  const [providerId, setProviderId] = useState('');
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  useEffect(() => {
    if (!speech) return;
    setEngine(speech.engine);
    setProviderId(speech.providerId ?? speech.providers[0]?.id ?? '');
    setModel(speech.model);
  }, [speech]);

  const providers = speech?.providers ?? [];
  const provider = providers.find((p) => p.id === providerId);
  const usingModel = engine === 'model';
  const dirty = !!speech && (engine !== speech.engine
    || (usingModel && (providerId !== (speech.providerId ?? '') || model.trim() !== speech.model)));
  const valid = !usingModel || (!!provider && !!model.trim());

  const save = async () => {
    setBusy(true);
    setNote(null);
    try {
      set(await saveSpeech({ engine, providerId: providerId || null, model: model.trim() }));
      setNote({ tone: 'ok', text: 'Saved.' });
    } catch (e) {
      setNote({ tone: 'bad', text: e instanceof Error ? e.message : 'That did not work.' });
    } finally {
      setBusy(false);
    }
  };

  const warning = (id: SpeechEngine): ReactNode =>
    id === 'apple' && voice?.appleDictation === false
      ? <>Not installed. Run <code className="font-mono">jarvis-core/dictation-helper/build.sh</code></>
      : id === 'model' && speech && !providers.length
        ? <>Add a Gemini or OpenAI-compatible provider on the <a href="#/models" className="text-accent hover:underline">Models page</a></>
        : null;

  if (error) {
    return (
      <div className="flex flex-wrap items-center gap-3 px-5 py-4"><Notice tone="bad">{error}</Notice><Button onClick={reload}>Try again</Button></div>
    );
  }

  return (
    <form className="space-y-4 px-5 py-4" onSubmit={(e) => { e.preventDefault(); if (dirty && valid) save(); }}>
      <fieldset disabled={!speech}>
        <legend className="mb-2 text-[14px] font-medium">Commands are heard by</legend>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
          {HEARD_BY.map((o) => (
            <ChoiceCard key={o.id} name="speech-engine" value={o.id} checked={engine === o.id}
                        onChange={() => { setEngine(o.id); setNote(null); }}
                        title={o.title} badge={o.id === 'whisper'} about={o.about} warn={warning(o.id)}
                        disabled={o.id === 'model' && !providers.length} />
          ))}
        </div>
      </fieldset>
      {usingModel && (
        <>
          <fieldset disabled={!providers.length} className="grid max-w-xl grid-cols-1 gap-3 sm:grid-cols-2">
            <legend className="sr-only">Model</legend>
            <Field label="Provider">
              {(id) => (
                <Select id={id} value={providerId} required onChange={(e) => { setProviderId(e.target.value); setNote(null); }}>
                  {!provider && <option value="" disabled>Choose one</option>}
                  {providers.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </Select>
              )}
            </Field>
            <Field label="Model">
              {(id) => <Input id={id} value={model} onChange={(e) => { setModel(e.target.value); setNote(null); }}
                              placeholder={provider ? MODEL_HINT[provider.kind] : undefined}
                              spellCheck={false} required className="font-mono" />}
            </Field>
          </fieldset>
          <p className="text-[13px] text-fg-muted">
            Listening for “Jarvis” stays on this Mac. Only the command after it is sent. If the model fails, Whisper is used.
          </p>
        </>
      )}
      <div className="flex flex-wrap items-center justify-end gap-3">
        {note && <div className="mr-auto"><Notice tone={note.tone}>{note.text}</Notice></div>}
        <Button type="submit" variant="primary" disabled={!dirty || !valid} busy={busy}>Save</Button>
      </div>
    </form>
  );
}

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

        <Section title="Spoken replies">
          <Row label="Speak replies" help="Reads answers aloud with the macOS voice.">{voice ? onOff(!voice.mute) : onOff(undefined)}</Row>
          <Row label="Voice">{voice ? <Value>{voice.voice}</Value> : onOff(undefined)}</Row>
        </Section>

        <div className="xl:col-span-2">
          <Section title="Voice to text">
            <Row label="Whisper model" help={core?.whisper === 'loaded' ? 'Loaded and ready.' : 'Loads on the first request.'}>
              {voice ? <Value>{voice.whisper}</Value> : onOff(undefined)}
            </Row>
            <HeardBy voice={voice} />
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
        </div>

        <div className="xl:col-span-2"><Section title="On screen">
          <Row label="States" help="The overlay and this page use the same colours.">
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(LOOK) as Phase[]).map((p) => (
                <span key={p} className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-[12px]">
                  <span className="h-2 w-2 rounded-full" style={{ background: LOOK[p].color }} aria-hidden />{LOOK[p].title}
                </span>
              ))}
            </div>
          </Row>
        </Section></div>

        <div className="xl:col-span-2"><LiveTyping voice={voice} /></div>
      </div>
    </div>
  );
}
