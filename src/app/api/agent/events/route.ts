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
import { handleCreateEvent } from "@/lib/eventRouteHandlers";
import type { EventStatus } from "@/lib/adminEventValidation";

export const dynamic = "force-dynamic";

interface AgentEventSummary {
  id: string;
  name: string;
  host: string | null;
  venue_name: string | null;
  address: string;
  lat: number;
  lng: number;
  starts_at: string;
  ends_at: string;
  status: EventStatus;
  link_url: string | null;
  flyer_key: string | null;
  updated_at: string;
}

const AGENT_LIST_SQL = `SELECT id, name, host, venue_name, address, lat, lng, starts_at, ends_at, status, link_url, flyer_key, updated_at
  FROM events
  ORDER BY (status = 'archived'), starts_at DESC
  LIMIT 500`;

export async function GET(req: NextRequest): Promise<Response> {
  const access = await authorizeEventsApi(req);
  if (access instanceof Response) return access;

  try {
    const { results } = await access.db.prepare(AGENT_LIST_SQL).all<AgentEventSummary>();
    return NextResponse.json(
      { ok: true, events: results },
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
