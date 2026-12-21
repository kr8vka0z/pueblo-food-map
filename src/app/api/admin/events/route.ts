/**
 * POST /api/admin/events — create an event as a draft, or publish it on
 * creation (#757). "Save draft" and "Publish" are the only create actions.
 *
 * Auth: getAdminDb() then requireAdminOrigin() (authorizeAdminWrite), both
 * throwing AccessDeniedError into one 401/403 shape. Handler logic lives in
 * src/lib/eventRouteHandlers.ts so the admin UI and scoped agent API share
 * validation, Pueblo-time conversion, atomic D1 + audit writes, and cache
 * purging.
 */

import type { NextRequest } from "next/server";
import { adminWriteAccess } from "@/lib/adminAuthErrors";
import { handleCreateEvent } from "@/lib/eventRouteHandlers";

export async function POST(req: NextRequest): Promise<Response> {
  const access = await adminWriteAccess(req);
  if (access instanceof Response) return access;
  return handleCreateEvent(req, access, { allowSubmissionId: true });
}
