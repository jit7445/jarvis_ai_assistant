import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { Badge, Button, Card, Field, Notice, SectionTitle, Select } from '../../components/ui.tsx';
import { type ModelChoice, modelsApi, type ModelsView, type Provider, RequestError,
         suggestedModel } from '../../lib/models.ts';
import { ModelPicker } from './ModelPicker.tsx';
import { ProviderCard, type TestState } from './ProviderCard.tsx';
import { ProviderDialog } from './ProviderDialog.tsx';

const MAX_FALLBACKS = 4;
const CONTEXTS = [4096, 8192, 16384, 32768, 65536, 131072];

interface Draft { primary: ModelChoice | null; fallbacks: (ModelChoice | null)[]; temperature: number; ollamaContext: number }

const draftOf = (v: ModelsView): Draft =>
  ({ primary: v.primary, fallbacks: v.fallbacks, temperature: v.temperature, ollamaContext: v.ollamaContext });

const message = (e: unknown) => (e instanceof RequestError ? e.message : 'That did not work.');

function ActiveModel({ view, providers, found, discovering, onDiscover, onSaved }: {
  view: ModelsView; providers: Provider[]; found: Record<string, string[]>; discovering: string | null;
  onDiscover: (id: string) => void; onSaved: (v: ModelsView) => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(view));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  useEffect(() => setDraft(draftOf(view)), [view]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(view));
  const usesOllama = [draft.primary, ...draft.fallbacks].some((c) => providers.find((p) => p.id === c?.providerId)?.kind === 'ollama');
  const set = (patch: Partial<Draft>) => { setDraft((d) => ({ ...d, ...patch })); setNote(null); };
  const setFallback = (i: number, value: ModelChoice | null) =>
    set({ fallbacks: draft.fallbacks.map((f, j) => (j === i ? value : f)) });
  const move = (i: number, by: number) => {
    const next = [...draft.fallbacks];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    set({ fallbacks: next });
  };

  const save = async () => {
    setBusy(true);
    try {
      const complete = (c: ModelChoice | null) => (c && c.model ? c : null);
      const saved = await modelsApi.choose({
        primary: complete(draft.primary),
        fallbacks: draft.fallbacks.map(complete).filter((c): c is ModelChoice => c !== null),
        temperature: draft.temperature, ollamaContext: draft.ollamaContext,
      });
      onSaved(saved);
      setNote({ tone: 'ok', text: 'Saved. Jarvis uses it from the next request.' });
    } catch (e) {
      setNote({ tone: 'bad', text: message(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-5">
      <div className="space-y-5">
        <div>
          <div className="mb-2 flex items-center justify-between gap-3">
            <h3 className="text-[13.5px] font-medium">Primary model</h3>
            {view.active[0] && <Badge tone="ok">In use: {view.active[0].label}</Badge>}
          </div>
          {providers.length === 0 ? (
            <p className="text-[13px] text-fg-muted">Add a provider below first.</p>
          ) : (
            <ModelPicker label="Primary" providers={providers} value={draft.primary} found={found}
                         discovering={discovering} onDiscover={onDiscover} onChange={(primary) => set({ primary })} />
          )}
          {!draft.primary && view.active[0] && (
            <p className="mt-2 text-[12.5px] text-fg-subtle">Nothing chosen, so Jarvis uses the model from your shell profile.</p>
          )}
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between gap-3">
            <div>
              <h3 className="text-[13.5px] font-medium">Fallbacks</h3>
              <p className="text-[12.5px] text-fg-subtle">Tried in order when the one before is down, rate-limited or refuses.</p>
            </div>
            <Button variant="ghost" disabled={draft.fallbacks.length >= MAX_FALLBACKS || providers.length === 0}
                    onClick={() => set({ fallbacks: [...draft.fallbacks, null] })}>
              <Plus className="h-3.5 w-3.5" />Add fallback
            </Button>
          </div>
          <ol className="space-y-2">
            {draft.fallbacks.map((fallback, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="mt-2 w-4 shrink-0 text-right font-mono text-[12px] text-fg-subtle">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <ModelPicker label={`Fallback ${i + 1}`} providers={providers} value={fallback} found={found}
                               discovering={discovering} onDiscover={onDiscover} onChange={(v) => setFallback(i, v)} />
                </div>
                <div className="flex shrink-0">
                  <button aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)} className="grid h-9 w-7 place-items-center rounded-md text-fg-subtle hover:text-fg disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" /></button>
                  <button aria-label="Move down" disabled={i === draft.fallbacks.length - 1} onClick={() => move(i, 1)} className="grid h-9 w-7 place-items-center rounded-md text-fg-subtle hover:text-fg disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" /></button>
                  <button aria-label="Remove fallback" onClick={() => set({ fallbacks: draft.fallbacks.filter((_, j) => j !== i) })} className="grid h-9 w-7 place-items-center rounded-md text-fg-subtle hover:text-bad"><X className="h-3.5 w-3.5" /></button>
                </div>
              </li>
            ))}
          </ol>
        </div>

        <div className="grid grid-cols-1 gap-4 border-t border-line pt-5 sm:grid-cols-2">
          <Field label={`Temperature: ${draft.temperature.toFixed(1)}`} hint="Lower is steadier. Claude and OpenAI's reasoning models ignore it.">
            {(id) => <input id={id} type="range" min={0} max={1.5} step={0.1} value={draft.temperature}
                            onChange={(e) => set({ temperature: Number(e.target.value) })} className="w-full accent-[var(--accent)]" />}
          </Field>
          {usesOllama && (
            <Field label="Ollama context" hint="More fits longer videos, and uses more memory.">
              {(id) => (
                <Select id={id} value={draft.ollamaContext} onChange={(e) => set({ ollamaContext: Number(e.target.value) })}>
                  {CONTEXTS.map((c) => <option key={c} value={c}>{(c / 1024).toFixed(0)}k tokens</option>)}
                </Select>
              )}
            </Field>
          )}
        </div>

        <div className="flex items-center justify-end gap-3">
          {note && <div className="mr-auto"><Notice tone={note.tone}>{note.text}</Notice></div>}
          {dirty && <Button variant="ghost" onClick={() => { setDraft(draftOf(view)); setNote(null); }}>Discard</Button>}
          <Button variant="primary" onClick={save} disabled={!dirty} busy={busy}>Save</Button>
        </div>
      </div>
    </Card>
  );
}

export function ModelsPage() {
  const [view, setView] = useState<ModelsView | null>(null);
  const [loadError, setLoadError] = useState('');
  const [found, setFound] = useState<Record<string, string[]>>({});
  const [discovering, setDiscovering] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, TestState>>({});
  const [problem, setProblem] = useState('');
  const [dialog, setDialog] = useState<{ open: boolean; editing: Provider | null }>({ open: false, editing: null });

  const load = useCallback(() => {
    setLoadError('');
    modelsApi.load().then(setView).catch((e) => setLoadError(message(e)));
  }, []);
  useEffect(load, [load]);

  const discover = useCallback(async (id: string) => {
    setDiscovering(id);
    setProblem('');
    try {
      const { models } = await modelsApi.discover(id);
      setFound((f) => ({ ...f, [id]: models }));
    } catch (e) {
      setProblem(message(e));
    } finally {
      setDiscovering(null);
    }
  }, []);

  const test = async (id: string, model: string) => {
    setTests((t) => ({ ...t, [id]: { busy: true } }));
    try {
      const result = await modelsApi.test(id, model);
      setTests((t) => ({ ...t, [id]: { busy: false, ok: true, result } }));
    } catch (e) {
      setTests((t) => ({ ...t, [id]: { busy: false, ok: false, error: message(e) } }));
    }
  };

  const remove = async (p: Provider) => {
    if (!confirm(`Remove ${p.label}? Its key is deleted from this Mac, and any model chosen from it is dropped.`)) return;
    try {
      setView(await modelsApi.remove(p.id));
    } catch (e) {
      setProblem(message(e));
    }
  };

  const presets = useMemo(() => new Map(view?.catalog.map((p) => [p.id, p]) ?? []), [view]);

  if (!view) {
    return (
      <div className="w-full max-w-6xl px-4 py-6 sm:px-7">
        {loadError ? (
          <div className="space-y-3"><Notice tone="bad">{loadError}</Notice><Button onClick={load}>Try again</Button></div>
        ) : (
          <div className="space-y-4" aria-busy="true">
            {[0, 1, 2].map((i) => <div key={i} className="h-28 animate-pulse rounded-2xl bg-surface-2" />)}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="w-full max-w-6xl space-y-8 px-4 py-6 sm:px-7">
      <p className="max-w-2xl text-[14px] leading-relaxed text-fg-muted">
        Connect any cloud or local model. The model only suggests what to do: Jarvis still checks every action
        and asks before anything it can’t undo.
      </p>

      <section>
        <SectionTitle title="Active model" hint="Used for sentences Jarvis doesn't understand on its own, chat, research and video notes." />
        <ActiveModel view={view} providers={view.providers} found={found} discovering={discovering}
                     onDiscover={discover} onSaved={setView} />
      </section>

      <section>
        <SectionTitle title="Providers" hint="Keys are stored encrypted on this Mac and never shown again."
                      action={<Button variant="primary" onClick={() => setDialog({ open: true, editing: null })}><Plus className="h-3.5 w-3.5" />Add provider</Button>} />
        {problem && <div className="mb-3"><Notice tone="bad">{problem}</Notice></div>}
        {view.providers.length === 0 ? (
          <Card className="flex flex-col items-center px-6 py-10 text-center">
            <p className="text-[14px] font-medium">No providers yet</p>
            <p className="mt-1 max-w-sm text-[13px] text-fg-muted">Add a cloud provider with an API key, or Ollama or LM Studio to keep everything on this Mac.</p>
            <Button className="mt-4" variant="primary" onClick={() => setDialog({ open: true, editing: null })}><Plus className="h-3.5 w-3.5" />Add provider</Button>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2 2xl:grid-cols-3">
            {view.providers.map((p) => (
              <ProviderCard key={p.id} provider={p} preset={presets.get(p.preset)} found={found[p.id]}
                            suggested={suggestedModel(view, p, found[p.id])} test={tests[p.id]}
                            discovering={discovering === p.id} onDiscover={() => discover(p.id)}
                            onTest={(model) => test(p.id, model)} onRemove={() => remove(p)}
                            onEdit={() => setDialog({ open: true, editing: p })} />
            ))}
            <button onClick={() => setDialog({ open: true, editing: null })}
                    className="flex min-h-40 flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-line-strong px-6 text-center transition hover:border-accent/60 hover:bg-surface/50">
              <Plus className="h-5 w-5 text-accent" />
              <span className="text-[14px] font-semibold">Add a provider</span>
              <span className="max-w-60 text-[12px] text-fg-muted">OpenAI, Groq, OpenRouter, Mistral, LM Studio, llama.cpp or any OpenAI-compatible server</span>
            </button>
          </div>
        )}
      </section>

      <ProviderDialog open={dialog.open} editing={dialog.editing} catalog={view.catalog}
                      onClose={() => setDialog({ open: false, editing: null })}
                      onSaved={(next, id) => {
                        setView(next);
                        setDialog({ open: false, editing: null });
                        void discover(id);
                      }} />
    </div>
  );
}
