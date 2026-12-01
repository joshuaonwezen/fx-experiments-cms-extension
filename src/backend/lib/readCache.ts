// A short-lived cache for FX and CMS reads. Opening the panel reads the same flag,
// ruleset, variations and version list several times within seconds (the status, then
// the results, then the status every action answers with), and on a page with hundreds
// of versions that ran into the APIs' rate limits. Module scope survives warm
// invocations of the function. A promise is cached, so identical reads in flight share
// one request. Any write through a client clears that client's scope, so an edit is
// always read back fresh.

const TTL_MS = 20_000;
const MAX_ENTRIES = 300;

const entries = new Map<string, {at: number; value: Promise<unknown>}>();

export function cachedRead<T>(scope: string, key: string, load: () => Promise<T>, ttlMs = TTL_MS): Promise<T> {
  const id = `${scope}\n${key}`;
  const hit = entries.get(id);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as Promise<T>;
  const value = load();
  entries.set(id, {at: Date.now(), value});
  // A failed read is never served from the cache.
  value.catch(() => {
    if (entries.get(id)?.value === value) entries.delete(id);
  });
  if (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest !== undefined) entries.delete(oldest);
  }
  return value;
}

export function clearScope(scope: string): void {
  for (const id of entries.keys()) {
    if (id.startsWith(`${scope}\n`)) entries.delete(id);
  }
}

/** Tests only. */
export function clearAll(): void {
  entries.clear();
}
