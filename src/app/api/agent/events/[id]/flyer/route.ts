/**
 * /api/agent/events/[id]/flyer — upload/update or remove an event's JPEG flyer
 * in R2 via the scoped Bearer-token Events API (EVENTS_API_TOKEN).
 */

import type { NextRequest } from "next/server";
import { authorizeEventsApi } from "@/lib/eventsApiAuth";
import { handleDeleteEventFlyer, handleUploadEventFlyer } from "@/lib/eventRouteHandlers";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const access = await authorizeEventsApi(req);
  if (access instanceof Response) return access;
  const { id } = await params;
  return handleUploadEventFlyer(req, access, id);
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const access = await authorizeEventsApi(req);
  if (access instanceof Response) return access;
  const { id } = await params;
  return handleDeleteEventFlyer(req, access, id);
}
