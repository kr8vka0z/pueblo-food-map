/**
 * PATCH /api/admin/events/[id] — edit an event and/or move it through its
 * life (#757). Auth: authorizeAdminWrite (session, then CSRF). Implementation
 * shared with /api/agent/events/[id] in src/lib/eventRouteHandlers.ts.
 */

import type { NextRequest } from "next/server";
import { adminWriteAccess } from "@/lib/adminAuthErrors";
import { handlePatchEvent } from "@/lib/eventRouteHandlers";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const access = await adminWriteAccess(req);
  if (access instanceof Response) return access;
  const { id } = await params;
  return handlePatchEvent(req, access, id);
}
