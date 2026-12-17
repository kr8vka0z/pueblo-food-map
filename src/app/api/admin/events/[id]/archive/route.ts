/**
 * POST /api/admin/events/[id]/archive — remove an event from everywhere but
 * the admin history (#757). Auth: authorizeAdminWrite (session, then CSRF).
 * Implementation shared with /api/agent/events/[id]/archive in
 * src/lib/eventRouteHandlers.ts.
 */

import type { NextRequest } from "next/server";
import { adminWriteAccess } from "@/lib/adminAuthErrors";
import { handleArchiveEvent } from "@/lib/eventRouteHandlers";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const access = await adminWriteAccess(req);
  if (access instanceof Response) return access;
  const { id } = await params;
  return handleArchiveEvent(req, access, id);
}
