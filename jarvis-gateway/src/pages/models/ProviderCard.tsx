import { useEffect, useState } from 'react';
import { Cloud, KeyRound, Laptop, Pencil, PlugZap, Trash2 } from 'lucide-react';
import { Badge, Button, Card, Input } from '../../components/ui.tsx';
import type { Preset, Provider, TestResult } from '../../lib/models.ts';

export type TestState = { busy: true } | { busy: false; ok: true; result: TestResult } | { busy: false; ok: false; error: string };

export function ProviderMark({ where, className = '' }: { where: 'cloud' | 'local'; className?: string }) {
  const Icon = where === 'local' ? Laptop : Cloud;
  return (
    <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-line bg-surface-2 text-fg-muted ${className}`}>
      <Icon className="h-4 w-4" />
    </span>
  );
}

export function ProviderCard({ provider, preset, found, suggested, test, discovering, onDiscover, onTest, onEdit, onRemove }: {
  provider: Provider;
  preset: Preset | undefined;
  found: string[] | undefined;
  suggested: string;
  test: TestState | undefined;
  discovering: boolean;
  onDiscover: () => void;
  onTest: (model: string) => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const [model, setModel] = useState(suggested);
  useEffect(() => { setModel((current) => current || suggested); }, [suggested]);
  const fromEnv = provider.source === 'environment';
  const where = preset?.where ?? 'cloud';

  return (
    <Card className="flex flex-col p-4">
      <div className="flex items-start gap-3">
        <ProviderMark where={where} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate text-[14.5px] font-semibold">{provider.label}</h3>
            <Badge tone={where === 'local' ? 'accent' : 'neutral'}>{where === 'local' ? 'On this Mac' : 'Cloud'}</Badge>
            {fromEnv && <Badge>{provider.keyFromPage ? 'Key replaced here' : 'Shell profile'}</Badge>}
          </div>
          <p className="mt-0.5 truncate font-mono text-[11.5px] text-fg-subtle">
            {provider.baseUrl || preset?.name || provider.kind}
          </p>
        </div>
        <div className="flex shrink-0 gap-0.5">
          {(!fromEnv || provider.kind !== 'ollama') && (
            <button onClick={onEdit} aria-label={fromEnv ? `Change the API key of ${provider.label}` : `Edit ${provider.label}`}
                    title={fromEnv ? 'Change the API key' : 'Edit'}
                    className="grid h-7 w-7 place-items-center rounded-md text-fg-subtle hover:bg-surface-2 hover:text-fg"><Pencil className="h-3.5 w-3.5" /></button>
          )}
          {!fromEnv && (
            <button onClick={onRemove} aria-label={`Remove ${provider.label}`} className="grid h-7 w-7 place-items-center rounded-md text-fg-subtle hover:bg-bad/10 hover:text-bad"><Trash2 className="h-3.5 w-3.5" /></button>
          )}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 text-[12.5px] text-fg-muted">
        <KeyRound className="h-3.5 w-3.5 text-fg-subtle" />
        {provider.keyHint ? <span>Key <span className="font-mono">{provider.keyHint}</span></span>
          : provider.keyNeeded ? <span className="text-warn">Needs an API key</span> : <span>No key needed</span>}
        {found && <span className="text-fg-subtle">· {found.length} {found.length === 1 ? 'model' : 'models'} found</span>}
      </div>

      <div className="mt-3 flex gap-2">
        <Input aria-label={`Model to test on ${provider.label}`} value={model} onChange={(e) => setModel(e.target.value.trim())}
               placeholder="Model to test" list={`found-${provider.id}`} spellCheck={false} className="h-8" />
        <datalist id={`found-${provider.id}`}>{found?.map((m) => <option key={m} value={m} />)}</datalist>
        <Button onClick={() => onTest(model)} disabled={!model} busy={test?.busy}>
          {!test?.busy && <PlugZap className="h-3.5 w-3.5" />}Test
        </Button>
        <Button variant="ghost" onClick={onDiscover} busy={discovering}>Find models</Button>
      </div>

      {test && test.busy === false && (
        <p className={`mt-2.5 text-[12.5px] ${test.ok ? 'text-ok' : 'text-bad'}`} role="status">
          {test.ok ? `Connected · answered in ${(test.result.latencyMs / 1000).toFixed(1)} s${test.result.reply ? ` · “${test.result.reply}”` : ''}`
                   : test.ok === false ? test.error : ''}
        </p>
      )}
    </Card>
  );
}
