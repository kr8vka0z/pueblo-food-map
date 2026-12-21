/**
 * POST /api/agent/events/[id]/archive — archive an event via the scoped
 * Bearer-token Events API (EVENTS_API_TOKEN).
 */

import type { NextRequest } from "next/server";
import { authorizeEventsApi } from "@/lib/eventsApiAuth";
import { handleArchiveEvent } from "@/lib/eventRouteHandlers";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const access = await authorizeEventsApi(req);
  if (access instanceof Response) return access;
  const { id } = await params;
  return handleArchiveEvent(req, access, id);
}
