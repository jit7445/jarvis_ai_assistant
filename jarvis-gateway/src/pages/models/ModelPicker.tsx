import { useId } from 'react';
import { RefreshCw } from 'lucide-react';
import type { ModelChoice, Provider } from '../../lib/models.ts';
import { Button, Input, Select } from '../../components/ui.tsx';

/** A provider and one of its models. The model is free text with the discovered names as
 * suggestions, because not every server can list its models. */
export function ModelPicker({ providers, value, onChange, found, onDiscover, discovering, label }: {
  providers: Provider[];
  value: ModelChoice | null;
  onChange: (value: ModelChoice | null) => void;
  found: Record<string, string[]>;
  onDiscover: (providerId: string) => void;
  discovering: string | null;
  label: string;
}) {
  const listId = useId();
  const models = value ? found[value.providerId] ?? [] : [];
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.3fr)_auto]">
      <Select aria-label={`${label} provider`} value={value?.providerId ?? ''}
              onChange={(e) => onChange(e.target.value ? { providerId: e.target.value, model: '' } : null)}>
        <option value="">Choose a provider…</option>
        {providers.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
      </Select>
      <Input aria-label={`${label} model`} list={listId} value={value?.model ?? ''} disabled={!value}
             placeholder={models.length ? `${models.length} models, type to filter` : 'Model name'}
             onChange={(e) => value && onChange({ ...value, model: e.target.value.trim() })} spellCheck={false} />
      <datalist id={listId}>{models.map((m) => <option key={m} value={m} />)}</datalist>
      <Button variant="ghost" disabled={!value} busy={discovering === value?.providerId}
              onClick={() => value && onDiscover(value.providerId)} title="Find the models this provider offers">
        {discovering !== value?.providerId && <RefreshCw className="h-3.5 w-3.5" />}
        Find models
      </Button>
    </div>
  );
}
