import { NextResponse } from "next/server";
import { clearAuthUserStateCache } from "@/lib/auth";
import { removeFactor } from "@/lib/auth/mfa/service";
import { isMfaRequiredRole } from "@/lib/auth/mfa/policy";
import { safeErrorResponse } from "@/lib/api/safe-error";
import { readBody, requireMfaUser, requireReauth, revokeOtherSessions } from "../../guard";

/** Retire un facteur. Mot de passe requis ; le dernier facteur d'un admin reste. */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await requireMfaUser();
  if (user instanceof NextResponse) return user;
  const body = await readBody(req);
  const denied = await requireReauth(user.id, body, user.authTime);
  if (denied) return denied;

  const { id } = await ctx.params;
  try {
    const result = await removeFactor(user.id, id, {
      requireFactor: isMfaRequiredRole(user.globalRole),
    });
    if (!result.ok) {
      return result.reason === "last_factor"
        ? NextResponse.json(
            { error: "Le dernier facteur d'un administrateur ne peut pas être retiré", code: "last_factor" },
            { status: 409 },
          )
        : NextResponse.json({ error: "Facteur introuvable" }, { status: 404 });
    }
    clearAuthUserStateCache(user.id);
    await revokeOtherSessions(user);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return safeErrorResponse(err, { context: "mfa/factors/delete" });
  }
}
