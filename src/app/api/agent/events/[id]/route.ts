/**
 * /api/agent/events/[id] — read or update/publish/cancel one event via the
 * scoped Bearer-token Events API (EVENTS_API_TOKEN).
 */

import { NextResponse, type NextRequest } from "next/server";
import { authorizeEventsApi } from "@/lib/eventsApiAuth";
import { loadEvent } from "@/lib/adminEventReads";
import { handlePatchEvent } from "@/lib/eventRouteHandlers";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const access = await authorizeEventsApi(req);
  if (access instanceof Response) return access;
  const { id } = await params;

  const event = await loadEvent(access.db, id);
  if (!event) {
    return NextResponse.json(
      { ok: false, error: "Not found" },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }
  return NextResponse.json(
    { ok: true, event },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const access = await authorizeEventsApi(req);
  if (access instanceof Response) return access;
  const { id } = await params;
  return handlePatchEvent(req, access, id);
}
