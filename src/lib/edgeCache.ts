/**
 * Workers Cache API (`caches.default`) helpers for public GET routes.
 *
 * - Never caches `degraded` fallbacks or non-200 responses so a transient D1 error or pre-publish
 *   404 cannot stick in the cache.
 * - `caches.default` is per-colo (no zone-wide purge from a Worker); `bustEdgeCache()` clears the
 *   current colo and the 60s `CACHE_TTL_SECONDS` bounds staleness everywhere else.
 */

import { NextResponse } from "next/server";
import { getCloudflareContext } from "@/lib/cloudflareContext";

const CACHE_TTL_SECONDS = 60;

export interface BestEffortResult<T> {
  data: T;
  /** True when `data` is an error fallback — never cached. */
  degraded: boolean;
  /** HTTP status (default 200); non-200 responses are never cached. */
  status?: number;
}

function edgeCacheDefault(): Cache | undefined {
  return (globalThis as { caches?: { default?: Cache } }).caches?.default;
}

/** Match -> build -> async `ctx.waitUntil(cache.put)` for non-degraded 200 responses only. */
export async function serveFromEdgeCache(
  cacheKey: Request,
  build: () => Promise<{ response: Response; degraded?: boolean }>,
): Promise<Response> {
  const cache = edgeCacheDefault();
  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  }

  const { response, degraded = false } = await build();

  if (cache && !degraded && response.status === 200) {
    try {
      const { ctx } = getCloudflareContext();
      ctx.waitUntil(cache.put(cacheKey, response.clone()));
    } catch {
      // No live ExecutionContext (local dev / tests).
    }
  }

  return response;
}

/** Best-effort per-colo delete of affected cache paths (errors never fail the triggering write). */
export async function bustEdgeCache(req: Request, paths: readonly string[]): Promise<void> {
  const cache = edgeCacheDefault();
  if (!cache) return;
  await Promise.all(
    paths.map(async (path) => {
      try {
        await cache.delete(new Request(new URL(path, req.url)));
      } catch {
        // best-effort only; 60s TTL bounds staleness
      }
    }),
  );
}

export interface EdgeCacheOptions {
  /** Key cache on origin + pathname without query string so path-based purges reach `?x=N` variants. */
  ignoreQuery?: boolean;
}

/** Serves JSON via `serveFromEdgeCache`, setting `no-store` on degraded or non-200 responses. */
export async function respondWithEdgeCache<T>(
  req: Request,
  load: () => Promise<BestEffortResult<T>>,
  { ignoreQuery = false }: EdgeCacheOptions = {},
): Promise<Response> {
  const { origin, pathname } = new URL(req.url);
  const cacheKey = new Request(ignoreQuery ? origin + pathname : req.url, req);

  return serveFromEdgeCache(cacheKey, async () => {
    const { data, degraded, status = 200 } = await load();
    const response = NextResponse.json(data, {
      status,
      headers: { "Cache-Control": status === 200 && !degraded ? `public, max-age=${CACHE_TTL_SECONDS}` : "no-store" },
    });
    return { response, degraded };
  });
}

/** Runs a D1 read, degrading throws to `{ data: fallback, degraded: true }` (never cached). */
export async function bestEffort<T>(
  load: (db: D1Database) => Promise<T>,
  fallback: T,
  logFailure: (message: string) => void,
): Promise<BestEffortResult<T>> {
  try {
    const { env } = getCloudflareContext();
    return { data: await load(env.ADMIN_DB), degraded: false };
  } catch (err) {
    logFailure(err instanceof Error ? err.message : "unknown error");
    return { data: fallback, degraded: true };
  }
}
