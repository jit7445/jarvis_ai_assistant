import { useEffect, useState } from 'react';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { Button, Dialog, Field, Input, Notice } from '../../components/ui.tsx';
import { modelsApi, type ModelsView, type Preset, type Provider, RequestError } from '../../lib/models.ts';
import { ProviderMark } from './ProviderCard.tsx';

function Gallery({ catalog, onPick }: { catalog: Preset[]; onPick: (p: Preset) => void }) {
  const groups: [string, Preset[]][] = [
    ['On this Mac', catalog.filter((p) => p.where === 'local')],
    ['Cloud', catalog.filter((p) => p.where === 'cloud')],
  ];
  return (
    <div className="space-y-5">
      {groups.map(([title, presets]) => (
        <section key={title}>
          <h3 className="mb-2 text-[11.5px] font-medium uppercase tracking-[0.08em] text-fg-subtle">{title}</h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {presets.map((preset) => (
              <button key={preset.id} onClick={() => onPick(preset)}
                      className="flex items-start gap-3 rounded-xl border border-line p-3 text-left transition hover:border-line-strong hover:bg-surface-2">
                <ProviderMark where={preset.where} className="h-8 w-8" />
                <span className="min-w-0">
                  <span className="block text-[13.5px] font-medium text-fg">{preset.name}</span>
                  <span className="mt-0.5 block text-[12px] leading-snug text-fg-muted">{preset.description}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** Add a provider (pick a type, then fill in its details) or edit one already added. */
export function ProviderDialog({ open, catalog, editing, onClose, onSaved }: {
  open: boolean;
  catalog: Preset[];
  editing: Provider | null;
  onClose: () => void;
  onSaved: (view: ModelsView, id: string) => void;
}) {
  const [preset, setPreset] = useState<Preset | null>(null);
  const [label, setLabel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    const current = editing ? catalog.find((p) => p.id === editing.preset)
      ?? catalog.find((p) => editing.source === 'environment' && p.kind === editing.kind) ?? null : null;
    setPreset(current);
    setLabel(editing?.label ?? '');
    setBaseUrl(editing?.baseUrl ?? '');
    setApiKey('');
    setError('');
  }, [open, editing, catalog]);

  const pick = (p: Preset) => { setPreset(p); setLabel(p.name); setBaseUrl(p.baseUrl); setError(''); };

  const fromEnv = editing?.source === 'environment';

  const run = async (change: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await change();
      setApiKey('');
    } catch (e) {
      setError(e instanceof RequestError ? e.message : 'That did not work.');
    } finally {
      setBusy(false);
    }
  };

  const resetKey = () => editing && run(async () => onSaved(await modelsApi.update(editing.id, { resetKey: true }), editing.id));

  const save = async () => {
    if (!preset) return;
    if (fromEnv && editing) return run(async () => onSaved(await modelsApi.update(editing.id, { apiKey }), editing.id));
    setBusy(true);
    setError('');
    try {
      const fields = { label, ...(preset.baseUrlEditable ? { baseUrl } : {}), ...(apiKey ? { apiKey } : {}) };
      if (editing) onSaved(await modelsApi.update(editing.id, fields), editing.id);
      else {
        const { id, ...view } = await modelsApi.add({ preset: preset.id, ...fields });
        onSaved(view, id);
      }
      setApiKey('');
    } catch (e) {
      setError(e instanceof RequestError ? e.message : 'That did not work.');
    } finally {
      setBusy(false);
    }
  };

  const title = fromEnv ? `Change the API key of ${editing?.label}` : editing ? `Edit ${editing.label}` : preset ? `Add ${preset.name}` : 'Add a model provider';
  return (
    <Dialog open={open} title={title} onClose={onClose}>
      {!preset ? <Gallery catalog={catalog} onPick={pick} /> : (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
          {fromEnv ? (
            <p className="text-[13px] leading-relaxed text-fg-muted">
              The new key is stored encrypted on this Mac and used instead of the one in your shell profile.
            </p>
          ) : (
            <>
              <p className="text-[13px] leading-relaxed text-fg-muted">{preset.description}</p>
              <Field label="Name">{(id) => <Input id={id} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} required />}</Field>
            </>
          )}
          {preset.baseUrlEditable && !fromEnv && (
            <Field label="Base URL" hint={preset.where === 'local' ? 'The address the local server listens on.' : 'https, unless the server is on this Mac.'}>
              {(id) => <Input id={id} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://…/v1" spellCheck={false} required className="font-mono" />}
            </Field>
          )}
          {preset.key !== 'none' && (
            <Field label={preset.key === 'optional' ? 'API key (optional for a server on this Mac)' : 'API key'}
                   hint={<>
                     {fromEnv ? `Current key ${editing?.keyHint ?? 'not set'}. ` : editing?.keyHint ? `Leave empty to keep the current key (${editing.keyHint}). ` : 'Stored encrypted on this Mac; it is never shown again. '}
                     {preset.keyUrl && <a href={preset.keyUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-accent hover:underline">Get a key<ExternalLink className="h-3 w-3" /></a>}
                   </>}>
              {(id) => <Input id={id} type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)}
                              autoComplete="off" spellCheck={false} required={(preset.key === 'required' && !editing) || fromEnv}
                              placeholder={editing?.keyHint && !fromEnv ? 'Unchanged' : 'Paste the new key'} className="font-mono" />}
            </Field>
          )}
          {error && <Notice tone="bad">{error}</Notice>}
          <div className="flex items-center justify-between pt-1">
            {!editing ? <Button type="button" variant="ghost" onClick={() => setPreset(null)}><ArrowLeft className="h-3.5 w-3.5" />Back</Button>
              : fromEnv && editing.keyFromPage ? <Button type="button" variant="ghost" onClick={resetKey} disabled={busy}>Use the shell profile key again</Button>
              : <span />}
            <Button type="submit" variant="primary" busy={busy}>{fromEnv ? 'Save key' : editing ? 'Save' : 'Add provider'}</Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
