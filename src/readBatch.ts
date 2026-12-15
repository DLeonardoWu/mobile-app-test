// Only memoize during a synchronous, read-only batch. Never reuse a snapshot across requests or writes.
let batch: Map<string, unknown> | undefined;

export function readBatch<T>(fn: () => T): T {
  if (batch) return fn();
  batch = new Map();
  try { return fn(); }
  finally { batch = undefined; }
}

export function readOnce<T>(key: string, load: () => T): T {
  if (!batch) return load();
  if (!batch.has(key)) batch.set(key, load());
  return batch.get(key) as T;
}
