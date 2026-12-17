/**
 * GET /api/admin/geocode?q=<address> — server-side address -> lat/lng lookup
 * via the US Census Bureau geocoder (#254 follow-up). Auth: getAdminDb() only
 * (read-only). Implementation shared with /api/agent/geocode in
 * src/lib/eventRouteHandlers.ts.
 */

import type { NextRequest } from "next/server";
import { getAdminDb } from "@/lib/adminDb";
import { adminAuthErrorResponse } from "@/lib/adminAuthErrors";
import { handleGeocode } from "@/lib/eventRouteHandlers";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  try {
    await getAdminDb(req.headers);
  } catch (err) {
    return adminAuthErrorResponse(err);
  }
  return handleGeocode(req);
}
