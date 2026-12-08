import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth/get-user";
import { listUserAuthSessions, revokeOwnAuthSession } from "@/lib/auth/session-store";
import { auditSecurity } from "@/lib/audit/security-events";
import { parseJson } from "@/lib/api/parse-json";
import { safeErrorResponse } from "@/lib/api/safe-error";

const deleteSchema = z.object({ id: z.string().uuid() }).strict();

/** Sessions actives de l'utilisateur connecté (ASVS V7.5.2), la courante marquée. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const currentSid = (user as { sid?: string }).sid;
  try {
    const rows = await listUserAuthSessions(user.id);
    return NextResponse.json({
      sessions: rows.map((r) => ({
        id: r.id,
        userAgent: r.userAgent,
        ip: r.ipHint,
        createdAt: r.createdAt,
        lastSeenAt: r.lastSeenAt,
        current: r.id === currentSid,
      })),
    });
  } catch (err) {
    return safeErrorResponse(err, { context: "auth/sessions GET" });
  }
}

/** Révoque une session de l'utilisateur connecté, jamais celle d'un autre compte. */
export async function DELETE(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const parsed = await parseJson(request, deleteSchema);
  if (!parsed.ok) return parsed.response;
  try {
    const revoked = await revokeOwnAuthSession(user.id, parsed.data.id);
    if (!revoked) return NextResponse.json({ error: "Session introuvable" }, { status: 404 });
    auditSecurity("session_revoked_by_user", {
      userId: user.id,
      result: "success",
      request,
      details: { sessionId: parsed.data.id },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return safeErrorResponse(err, { context: "auth/sessions DELETE" });
  }
}
