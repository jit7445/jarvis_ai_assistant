import { failKind, LLMError } from "../llm.ts";

export async function postJson(url: string, body: object, headers: Record<string, string>,
                               timeoutMs: number): Promise<any> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST", body: JSON.stringify(body),
      headers: { "content-type": "application/json", ...headers },
      signal: AbortSignal.timeout(timeoutMs), redirect: "error",
    });
  } catch {
    throw new LLMError("upstream");
  }
  if (!response.ok) throw new LLMError(failKind(response.status));
  try {
    return await response.json();
  } catch {
    throw new LLMError("bad");
  }
}

export function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}
