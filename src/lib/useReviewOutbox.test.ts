/**
 * useReviewOutbox tests (#992 slice B): when the batch is sent, what Undo
 * cancels, how per-item and network failures come back, the page-hide and
 * unmount sends with keepalive, and the 100-action chunking.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { BATCH_URL, NETWORK_FAILURE, useReviewOutbox, type BatchAction } from "@/lib/useReviewOutbox";

type Sent = { actions: BatchAction[] };

function okResponse(results: unknown[]) {
  return { ok: true, status: 200, json: async () => ({ ok: true, results }) };
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  // Default server: every item applies.
  fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const { actions } = JSON.parse(init.body as string) as Sent;
    return okResponse(actions.map((a) => ({ kind: a.kind, id: a.id, ok: true })));
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const approve = (id: number): BatchAction => ({ kind: "proposal", id, action: "approve" });
const sentBodies = () => fetchMock.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string) as Sent);

function setup() {
  const onSent = vi.fn();
  const hook = renderHook(() => useReviewOutbox(onSent));
  return { ...hook, onSent };
}

describe("useReviewOutbox", () => {
  it("sends every decision in one POST 4 s after the last one, then refreshes once", async () => {
    const { result, onSent } = setup();
    act(() => result.current.decide(approve(1)));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    act(() => result.current.decide({ kind: "submission", id: 7, action: "done" }));
    await act(() => vi.advanceTimersByTimeAsync(3999));
    expect(fetchMock).not.toHaveBeenCalled();

    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(BATCH_URL);
    expect(sentBodies()[0].actions).toEqual([approve(1), { kind: "submission", id: 7, action: "done" }]);
    expect(result.current.entries["proposal-1"].status).toBe("sent");
    expect(onSent).toHaveBeenCalledTimes(1);
  });

  it("never waits more than 10 s after the oldest unsent decision", async () => {
    const { result } = setup();
    for (let id = 1; id <= 4; id++) {
      act(() => result.current.decide(approve(id)));
      await act(() => vi.advanceTimersByTimeAsync(3000));
    }
    // 12 s of steady decisions: the first send went at 10 s with the first four.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentBodies()[0].actions).toHaveLength(4);
  });

  it("Undo before the send drops the decision and nothing is posted", async () => {
    const { result, onSent } = setup();
    act(() => result.current.decide(approve(1)));
    act(() => result.current.decide(approve(2)));
    act(() => {
      expect(result.current.undoLatest()).toBe("proposal-2");
    });
    act(() => result.current.undo("proposal-1"));
    await act(() => vi.advanceTimersByTimeAsync(20000));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.entries).toEqual({});
    expect(onSent).not.toHaveBeenCalled();
  });

  it("a failed item comes back failed with the server's message; handled counts as done", async () => {
    fetchMock.mockResolvedValueOnce(
      okResponse([
        { kind: "proposal", id: 1, ok: false, error: "stale", message: "This place changed since the card was made." },
        { kind: "proposal", id: 2, ok: false, error: "already_reviewed", handled: true },
      ]),
    );
    const { result } = setup();
    act(() => result.current.decide(approve(1)));
    act(() => result.current.decide(approve(2)));
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(result.current.entries["proposal-1"]).toMatchObject({ status: "failed", message: "This place changed since the card was made." });
    expect(result.current.entries["proposal-2"].status).toBe("sent");
    // A failed item can be decided again.
    act(() => result.current.decide({ kind: "proposal", id: 1, action: "reject" }));
    expect(result.current.entries["proposal-1"].status).toBe("queued");
  });

  it("a network failure fails every item in the request and does not refresh", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { result, onSent } = setup();
    act(() => result.current.decide(approve(1)));
    act(() => result.current.decide(approve(2)));
    await act(() => vi.advanceTimersByTimeAsync(4000));
    for (const key of ["proposal-1", "proposal-2"]) {
      expect(result.current.entries[key]).toMatchObject({ status: "failed", message: NETWORK_FAILURE });
    }
    expect(onSent).not.toHaveBeenCalled();
  });

  it.each([
    ["pagehide", () => window.dispatchEvent(new Event("pagehide"))],
    [
      "visibilitychange to hidden",
      () => {
        vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
        document.dispatchEvent(new Event("visibilitychange"));
      },
    ],
  ])("%s sends at once with keepalive", async (_name, trigger) => {
    const { result } = setup();
    act(() => result.current.decide(approve(1)));
    await act(async () => trigger());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0][1] as RequestInit).keepalive).toBe(true);
  });

  it("unmounting (leaving review mode) sends at once with keepalive", async () => {
    const { result, unmount } = setup();
    act(() => result.current.decide(approve(1)));
    await act(async () => unmount());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0][1] as RequestInit).keepalive).toBe(true);
  });

  it("more than 100 decisions go as chunks of 100, one after another", async () => {
    const { result, onSent } = setup();
    act(() => {
      for (let id = 1; id <= 150; id++) result.current.decide(approve(id));
    });
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(sentBodies().map((b) => b.actions.length)).toEqual([100, 50]);
    expect(sentBodies()[1].actions[0]).toEqual(approve(101));
    expect(Object.values(result.current.entries).every((e) => e.status === "sent")).toBe(true);
    expect(onSent).toHaveBeenCalledTimes(1);
  });

  it("pagehide starts every chunk at once, without waiting for the first answer", async () => {
    fetchMock.mockImplementation(() => new Promise(() => {}));
    const { result } = setup();
    act(() => {
      for (let id = 1; id <= 150; id++) result.current.decide(approve(id));
    });
    await act(async () => window.dispatchEvent(new Event("pagehide")));
    expect(sentBodies().map((b) => b.actions.length)).toEqual([100, 50]);
    expect(fetchMock.mock.calls.every(([, init]) => (init as RequestInit).keepalive === true)).toBe(true);
  });

  it("a timed send uses keepalive too, so a tab close mid-request does not abort it", async () => {
    const { result } = setup();
    act(() => result.current.decide(approve(1)));
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect((fetchMock.mock.calls[0][1] as RequestInit).keepalive).toBe(true);
  });
});
