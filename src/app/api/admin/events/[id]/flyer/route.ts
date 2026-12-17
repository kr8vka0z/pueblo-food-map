/**
 * /api/admin/events/[id]/flyer — manage the flyer image on one event (#760).
 *
 *   GET    — streams the stored bytes for the admin edit preview (a draft has
 *            no public URL). Session only, like the box-photo preview; `no-store`.
 *   POST   — multipart upload / alt-text update (shared via eventRouteHandlers.ts).
 *   DELETE — JSON `{ expectedUpdatedAt }` removal (shared via eventRouteHandlers.ts).
 *
 * Writes are gated by authorizeAdminWrite (session, then requireAdminOrigin)
 * BEFORE any body is read or any storage touched.
 */

import type { NextRequest } from "next/server";
import { getCloudflareContext } from "@/lib/cloudflareContext";
import { adminReadAccess, adminWriteAccess } from "@/lib/adminAuthErrors";
import { FLYER_CONTENT_TYPES, type FlyerExt } from "@/lib/eventFlyers";
import { handleDeleteEventFlyer, handleUploadEventFlyer } from "@/lib/eventRouteHandlers";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const access = await adminReadAccess(req);
  if (access instanceof Response) return access;
  const { id } = await params;
  const row = await access.db.prepare("SELECT flyer_key FROM events WHERE id = ?").bind(id).first<{ flyer_key: string | null }>();
  if (!row?.flyer_key) return new Response(null, { status: 404 });
  const { env } = await getCloudflareContext({ async: true });
  const object = await env.EVENT_FLYERS.get(row.flyer_key);
  if (!object) return new Response(null, { status: 404 });
  const type = FLYER_CONTENT_TYPES[row.flyer_key.split(".").pop() as FlyerExt];
  if (!type) return new Response(null, { status: 404 });
  return new Response(await object.arrayBuffer(), {
    headers: { "Content-Type": type, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" },
  });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const access = await adminWriteAccess(req);
  if (access instanceof Response) return access;
  const { id } = await params;
  return handleUploadEventFlyer(req, access, id);
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const access = await adminWriteAccess(req);
  if (access instanceof Response) return access;
  const { id } = await params;
  return handleDeleteEventFlyer(req, access, id);
}
