/** The Models page's view of the gateway: mirrors server/models.ts, without ever holding a key
 * that was saved (only ones being typed in). */

export type Kind = 'gemini' | 'anthropic' | 'openai' | 'ollama';

export interface Preset {
  id: string;
  kind: Kind;
  name: string;
  description: string;
  where: 'cloud' | 'local';
  baseUrl: string;
  baseUrlEditable: boolean;
  key: 'required' | 'optional' | 'none';
  keyUrl?: string;
  exampleModel?: string;
}

export interface Provider {
  id: string;
  kind: Kind;
  preset: string;
  label: string;
  baseUrl: string;
  source: 'settings' | 'environment';
  keyHint: string | null;
  keyNeeded: boolean;
  envModel?: string;
  /** The shell-profile provider's key was replaced on this page. */
  keyFromPage?: boolean;
}

export interface ModelChoice { providerId: string; model: string }

export interface ModelsView {
  catalog: Preset[];
  providers: Provider[];
  primary: ModelChoice | null;
  fallbacks: ModelChoice[];
  temperature: number;
  ollamaContext: number;
  active: (ModelChoice & { label: string })[];
}

export interface TestResult { latencyMs: number; reply: string }

export class RequestError extends Error {}

async function request<T>(method: string, path: string, body?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/models${path}`, {
      method, headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new RequestError("The gateway didn't answer. Is Jarvis running?");
  }
  if (!(response.headers.get('content-type') ?? '').includes('application/json')) {
    throw new RequestError('The gateway running now is older than this page. Restart Jarvis with scripts/dev.sh.');
  }
  const data = await response.json().catch(() => ({}));
  if (response.status === 404) {
    throw new RequestError('The gateway running now is older than this page. Restart Jarvis with scripts/dev.sh.');
  }
  if (!response.ok) throw new RequestError(data.error ?? 'That did not work.');
  return data as T;
}

async function loadView(): Promise<ModelsView> {
  const view = await request<ModelsView>('GET', '/');
  if (!Array.isArray(view?.catalog) || !Array.isArray(view?.providers)) {
    throw new RequestError('The gateway sent something this page does not understand. Restart Jarvis with scripts/dev.sh.');
  }
  return view;
}

export const modelsApi = {
  load: loadView,
  add: (input: { preset: string; label?: string; baseUrl?: string; apiKey?: string }) =>
    request<ModelsView & { id: string }>('POST', '/providers', input),
  update: (id: string, input: { label?: string; baseUrl?: string; apiKey?: string; resetKey?: boolean }) =>
    request<ModelsView>('PATCH', `/providers/${encodeURIComponent(id)}`, input),
  remove: (id: string) => request<ModelsView>('DELETE', `/providers/${encodeURIComponent(id)}`),
  discover: (id: string) => request<{ models: string[] }>('POST', `/providers/${encodeURIComponent(id)}/discover`),
  test: (id: string, model: string) => request<TestResult>('POST', `/providers/${encodeURIComponent(id)}/test`, { model }),
  choose: (input: { primary: ModelChoice | null; fallbacks: ModelChoice[]; temperature: number; ollamaContext: number }) =>
    request<ModelsView>('PUT', '/selection', input),
};

/** A model to try first for a provider: what is already chosen for it, then what the shell
 * profile names, then the first one found, then the preset's example. */
export function suggestedModel(view: ModelsView, provider: Provider, found: string[] | undefined): string {
  const chosen = [view.primary, ...view.fallbacks].find((c) => c?.providerId === provider.id)?.model;
  const preset = view.catalog.find((p) => p.id === provider.preset);
  return chosen ?? provider.envModel ?? found?.[0] ?? preset?.exampleModel ?? '';
}
