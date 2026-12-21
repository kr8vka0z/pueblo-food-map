/**
 * /api/agent/events — scoped Bearer-token API for listing and creating
 * special events without direct D1 writes.
 *
 * Auth: authorizeEventsApi(req) (EVENTS_API_TOKEN runtime secret, fail-closed
 * 401). Never reads Better Auth cookies and never touches venues, users,
 * publish, or public submissions (`allowSubmissionId: false`).
 */

import { NextResponse, type NextRequest } from "next/server";
import { authorizeEventsApi } from "@/lib/eventsApiAuth";
import { loadEventList } from "@/lib/adminEventReads";
import { handleCreateEvent } from "@/lib/eventRouteHandlers";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const access = await authorizeEventsApi(req);
  if (access instanceof Response) return access;

  try {
    const events = await loadEventList(access.db);
    return NextResponse.json(
      { ok: true, events },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: "read_failed", message: "Could not load events." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function POST(req: NextRequest): Promise<Response> {
  const access = await authorizeEventsApi(req);
  if (access instanceof Response) return access;
  return handleCreateEvent(req, access, { allowSubmissionId: false });
}
