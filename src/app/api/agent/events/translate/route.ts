/**
 * POST /api/agent/events/translate — "Suggest Spanish" via Workers AI for the
 * scoped Bearer-token Events API (EVENTS_API_TOKEN).
 */

import type { NextRequest } from "next/server";
import { authorizeEventsApi } from "@/lib/eventsApiAuth";
import { handleTranslateEvent } from "@/lib/eventRouteHandlers";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const access = await authorizeEventsApi(req);
  if (access instanceof Response) return access;
  return handleTranslateEvent(req);
}
