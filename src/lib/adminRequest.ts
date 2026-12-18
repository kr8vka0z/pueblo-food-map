// adminRequest.ts — reject-reason parsing shared by the admin reject routes (submissions, proposals, box photos, box adopters) and the review batch route.

/**
 * Optional `{ reason }` from the JSON body: trimmed, cut to `max` characters,
 * or null when absent, blank or not a string. Never throws: a reject can be a
 * plain button click with no body, which is not an error. Each route keeps
 * its own cap (500 for box photos and adopters, 1000 for submissions and proposals).
 */
export async function readOptionalReason(req: Request, max: number): Promise<string | null> {
  try {
    return cleanReason(((await req.json()) as { reason?: unknown } | null)?.reason, max);
  } catch {
    return null; // no body / not JSON
  }
}

/** The same trim-and-cap for a reason already parsed (the review batch route's per-item reason). */
export function cleanReason(raw: unknown, max: number): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed === "" ? null : trimmed.slice(0, max);
}
