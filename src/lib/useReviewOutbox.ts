/**
 * useReviewOutbox — the Places review queue's client outbox (#992 slice B).
 * A decision (approve, reject, done) is held here first and sent with its
 * neighbours as ONE POST /api/admin/review/batch: 4 s after the last
 * decision, never later than 10 s after the oldest unsent one, and at once
 * when the page hides or the queue unmounts. Until it is sent, Undo simply
 * drops it. reduceOutbox is the pure part (what each decision's state is);
 * the hook adds the timers, the fetch and the page listeners.
 *
 * Per-item results: ok, or handled (already reviewed, superseded, already on
 * the map), means done; anything else fails that one item with the server's
 * message. A network failure or a refused request fails every item in it.
 */

import { useCallback, useEffect, useRef, useState } from "react";

export type BatchAction =
  | { kind: "proposal"; id: number; action: "approve" | "reject"; reason?: string }
  | { kind: "submission"; id: number; action: "done" | "reject"; reason?: string };

export type OutboxStatus = "queued" | "sending" | "sent" | "failed";

export interface OutboxEntry {
  action: BatchAction;
  status: OutboxStatus;
  /** Decision order, so Undo takes the latest and a send keeps the order they were made in. */
  seq: number;
  message?: string;
}

/** Keyed like reviewItemKey (src/lib/publicSubmissions.ts): "proposal-12", "submission-3". */
export type OutboxState = Record<string, OutboxEntry>;

export type OutboxEvent =
  | { type: "decide"; action: BatchAction; seq: number }
  | { type: "undo"; key: string }
  | { type: "sending"; keys: string[] }
  | { type: "results"; results: { key: string; ok: boolean; message?: string }[] };

export const BATCH_URL = "/api/admin/review/batch";
export const QUIET_MS = 4000;
export const MAX_WAIT_MS = 10000;
/** The batch route refuses more than 100 actions in one request. */
export const CHUNK_SIZE = 100;
export const NETWORK_FAILURE = "Not saved. Check your connection and try again.";
export const GENERIC_FAILURE = "This change was not saved. Try again.";

export function actionKey(a: { kind: string; id: number }): string {
  return `${a.kind}-${a.id}`;
}

export function reduceOutbox(state: OutboxState, event: OutboxEvent): OutboxState {
  switch (event.type) {
    case "decide": {
      const key = actionKey(event.action);
      // A failed item can be decided again; anything else is already decided.
      if (state[key] && state[key].status !== "failed") return state;
      return { ...state, [key]: { action: event.action, status: "queued", seq: event.seq } };
    }
    case "undo": {
      if (state[event.key]?.status !== "queued") return state;
      const next = { ...state };
      delete next[event.key];
      return next;
    }
    case "sending": {
      const next = { ...state };
      for (const key of event.keys) {
        if (next[key]?.status === "queued") next[key] = { ...next[key], status: "sending" };
      }
      return next;
    }
    case "results": {
      const next = { ...state };
      for (const r of event.results) {
        const cur = next[r.key];
        if (cur?.status !== "sending") continue;
        next[r.key] = r.ok ? { action: cur.action, seq: cur.seq, status: "sent" } : { ...cur, status: "failed", message: r.message };
      }
      return next;
    }
  }
}

/** The unsent decisions, oldest first. */
export function queuedActions(state: OutboxState): { key: string; action: BatchAction }[] {
  return Object.entries(state)
    .filter(([, e]) => e.status === "queued")
    .sort(([, a], [, b]) => a.seq - b.seq)
    .map(([key, e]) => ({ key, action: e.action }));
}

type BatchResult = { kind: string; id: number; ok: boolean; message?: string; handled?: boolean };

async function sendChunk(
  chunk: { key: string; action: BatchAction }[],
  keepalive: boolean,
): Promise<{ sent: boolean; results: { key: string; ok: boolean; message?: string }[] }> {
  const failAll = (message: string) => ({ sent: false, results: chunk.map((c) => ({ key: c.key, ok: false, message })) });
  let res: Response;
  try {
    // ponytail: a keepalive body over 64 KB is refused by the browser, which
    // lands here as a network failure. 100 actions only pass that with long
    // reject reasons on every one; upgrade path: smaller chunks when keepalive.
    res = await fetch(BATCH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actions: chunk.map((c) => c.action) }),
      keepalive,
    });
  } catch {
    return failAll(NETWORK_FAILURE);
  }
  const data = (await res.json().catch(() => null)) as { ok?: boolean; results?: BatchResult[] } | null;
  if (!res.ok || !data?.ok || !Array.isArray(data.results)) return failAll(GENERIC_FAILURE);
  // Matched by (kind, id), not position: a missing result fails its item instead of shifting the rest.
  const byKey = new Map(data.results.map((r) => [actionKey(r), r]));
  return {
    sent: true,
    results: chunk.map(({ key }) => {
      const r = byKey.get(key);
      return r && (r.ok || r.handled) ? { key, ok: true } : { key, ok: false, message: r?.message ?? GENERIC_FAILURE };
    }),
  };
}

export function useReviewOutbox(onSent: () => void) {
  const [entries, setEntries] = useState<OutboxState>({});
  // WHY a ref beside the state: the timer, pagehide and unmount sends must
  // read what is queued right now, not the state of the last render.
  const stateRef = useRef<OutboxState>({});
  const seqRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const oldestRef = useRef<number | null>(null);
  const onSentRef = useRef(onSent);
  useEffect(() => {
    onSentRef.current = onSent;
  });

  const apply = useCallback((event: OutboxEvent) => {
    stateRef.current = reduceOutbox(stateRef.current, event);
    setEntries(stateRef.current);
  }, []);

  const clearTimer = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    oldestRef.current = null;
  }, []);

  const flush = useCallback(
    async (keepalive = false) => {
      clearTimer();
      const queued = queuedActions(stateRef.current);
      if (queued.length === 0) return;
      // Marked sending before the first await, so a second flush (pagehide
      // during a timed send) never posts the same decision twice.
      apply({ type: "sending", keys: queued.map((q) => q.key) });
      let anySent = false;
      // One chunk after another, never in parallel: the server applies them in order.
      for (let i = 0; i < queued.length; i += CHUNK_SIZE) {
        const { sent, results } = await sendChunk(queued.slice(i, i + CHUNK_SIZE), keepalive);
        anySent ||= sent;
        apply({ type: "results", results });
      }
      if (anySent) onSentRef.current();
    },
    [apply, clearTimer],
  );

  const decide = useCallback(
    (action: BatchAction) => {
      apply({ type: "decide", action, seq: ++seqRef.current });
      const now = Date.now();
      oldestRef.current ??= now;
      if (timerRef.current) clearTimeout(timerRef.current);
      const wait = Math.max(0, Math.min(QUIET_MS, oldestRef.current + MAX_WAIT_MS - now));
      timerRef.current = setTimeout(() => void flush(), wait);
    },
    [apply, flush],
  );

  const undo = useCallback(
    (key: string) => {
      apply({ type: "undo", key });
      if (queuedActions(stateRef.current).length === 0) clearTimer();
    },
    [apply, clearTimer],
  );

  /** Undoes the latest decision not yet sent; returns its key, or null when there is none. */
  const undoLatest = useCallback((): string | null => {
    const queued = queuedActions(stateRef.current);
    const latest = queued[queued.length - 1]?.key ?? null;
    if (latest) undo(latest);
    return latest;
  }, [undo]);

  useEffect(() => {
    const onPageHide = () => void flush(true);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") void flush(true);
    };
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onVisibility);
      // Leaving review mode or the page unmounts the queue: send what is left.
      void flush(true);
    };
  }, [flush]);

  return { entries, decide, undo, undoLatest };
}
