/**
 * Validates that a server 422 JSON payload carries a non-empty plain-object
 * `errors` map before handing it to form state; returns null otherwise so the
 * form falls back to its generic failure alert instead of crashing on render.
 */
export function parseFieldErrors<T extends Record<string, string | undefined>>(data: unknown): T | null {
  const raw = data && typeof data === "object" ? (data as { errors?: unknown }).errors : null;
  return raw && typeof raw === "object" && !Array.isArray(raw) && Object.keys(raw).length > 0 ? (raw as T) : null;
}
