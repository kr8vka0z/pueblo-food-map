/**
 * POST /api/admin/events/translate — "Suggest Spanish" for the admin event
 * form (#757). Auth: authorizeAdminWrite (session, then Origin check).
 * Implementation shared with /api/agent/events/translate in
 * src/lib/eventRouteHandlers.ts.
 */

import type { NextRequest } from "next/server";
import { adminWriteAccess } from "@/lib/adminAuthErrors";
import { handleTranslateEvent } from "@/lib/eventRouteHandlers";

export async function POST(req: NextRequest): Promise<Response> {
  const denied = await adminWriteAccess(req);
  if (denied instanceof Response) return denied;
  return handleTranslateEvent(req);
}
