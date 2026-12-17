/**
 * GET /api/agent/geocode?q=<address> — US Census geocoder lookup for the
 * scoped Bearer-token Events API (EVENTS_API_TOKEN).
 */

import type { NextRequest } from "next/server";
import { authorizeEventsApi } from "@/lib/eventsApiAuth";
import { handleGeocode } from "@/lib/eventRouteHandlers";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const access = await authorizeEventsApi(req);
  if (access instanceof Response) return access;
  return handleGeocode(req);
}
