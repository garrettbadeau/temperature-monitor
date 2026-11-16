"use client";

import { useEffect, useState } from "react";

export type PollingOptions = {
  intervalMs: number | null; // null: fetch once per fetcher change, no refresh
  enabled?: boolean; // false: do not fetch (keeps the last data)
};

export type PollingState<T> = { data: T | null; error: string | null; loading: boolean };

// Run `fetcher` now and then every `intervalMs`. `fetcher` must be memoized (useCallback):
// a new function means new inputs, so the previous request is aborted and data is reloaded.
// Older responses never overwrite newer ones; unmount aborts anything in flight.
export function usePolling<T>(
  fetcher: (signal: AbortSignal) => Promise<T>,
  { intervalMs, enabled = true }: PollingOptions,
): PollingState<T> {
  const [state, setState] = useState<PollingState<T>>({ data: null, error: null, loading: true });

  useEffect(() => {
    if (!enabled) {
      setState((s) => (s.loading ? { ...s, loading: false } : s));
      return;
    }
    let current: AbortController | null = null;
    let disposed = false;

    async function load() {
      current?.abort(); // supersede any slower, older request
      const controller = new AbortController();
      current = controller;
      try {
        const data = await fetcher(controller.signal);
        if (disposed || controller.signal.aborted) return;
        setState({ data, error: null, loading: false });
      } catch (err) {
        if (disposed || controller.signal.aborted) return;
        setState((s) => ({ ...s, error: err instanceof Error ? err.message : String(err), loading: false }));
      }
    }

    setState((s) => (s.loading ? s : { ...s, loading: true }));
    load();
    const id = intervalMs === null ? null : setInterval(load, intervalMs);
    return () => {
      disposed = true;
      current?.abort();
      if (id !== null) clearInterval(id);
    };
  }, [fetcher, intervalMs, enabled]);

  return state;
}

// GET JSON, throwing the API's `error` message (or the HTTP status) on failure.
export async function fetchJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`);
  return res.json();
}
