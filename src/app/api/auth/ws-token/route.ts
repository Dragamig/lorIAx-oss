import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/get-user";
import { signWsToken } from "@/lib/collab/sign-ws-token";
import { getRequestOrgId } from "@/lib/org/get-request-org";
import logger from "@/lib/logger";
import { checkRateLimitAsync, RATE_LIMITS } from "@/lib/rate-limit";
import { checkAccountUsable, loadAccountState, type AccountState, type AccountVia } from "@/lib/auth/account-state";

/** Compte absent : refus (fail-closed). */
function accountUnusableReason(state: AccountState | null, via: AccountVia) {
  return state ? checkAccountUsable(state, { via }) : "suspended";
}

/**
 * GET /api/auth/ws-token
 * Returns a short-lived JWT for WebSocket authentication.
 * The main session JWT is HTTP-only and cannot be read by client JS.
 *
 * Le jeton porte l'organisation courante (`orgId`), résolue **ici** depuis le
 * sous-domaine tant que le contexte HTTP existe : le canal WebSocket n'a pas
 * d'en-tête `x-org-slug` et ne peut pas la résoudre lui-même. Signée, la valeur
 * est digne de confiance à la validation (`verifyWsToken`) et sert au
 * cloisonnement multi-tenant de la collaboration temps réel. Elle n'est jamais
 * déclarée par le client.
 */
export async function GET(request: Request) {
  // Usage du jeton (clé et audience distinctes). Sans paramètre : collab (anciens clients).
  const audParam = new URL(request.url).searchParams.get("aud");
  const audience = audParam === "chat" ? "chat" : "collab";
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const rl = await checkRateLimitAsync(`ws_token:${user.id}`, RATE_LIMITS.wsToken);
  if (!rl.success) {
    return NextResponse.json(
      { error: "Trop de requêtes" },
      { status: 429, headers: { "Retry-After": String(Math.ceil((rl.resetAt - Date.now()) / 1000)) } }
    );
  }

  // Voie non interactive (V6.3.4) : état de compte relu en base, mêmes contrôles que les autres voies.
  const reason = accountUnusableReason(await loadAccountState(user.id), "ws_token");
  if (reason) {
    logger.warn({ userId: user.id, reason }, "[ws-token] Compte inutilisable, jeton refusé");
    return NextResponse.json({ error: "Compte inutilisable" }, { status: 403 });
  }

  // R17 : le jeton est lié à la session. Une session sans `sid` (jeton antérieur à
  // auth_sessions) doit se reconnecter.
  const sid = (user as { sid?: string }).sid;
  if (!sid) {
    return NextResponse.json({ error: "Session à renouveler" }, { status: 401 });
  }

  // Fail-closed : sans organisation résolue, pas de jeton WebSocket
  const orgId = await getRequestOrgId(user);
  if (!orgId) {
    logger.warn({ userId: user.id }, "[ws-token] Organisation non résolue — jeton refusé");
    return NextResponse.json({ error: "Organisation introuvable" }, { status: 403 });
  }

  try {
    const token = await signWsToken(user, { orgId, expiresIn: "60s", audience });
    if (!token) return NextResponse.json({ error: "Session à renouveler" }, { status: 401 });
    return NextResponse.json({ token });
  } catch {
    return NextResponse.json({ error: "Token generation failed" }, { status: 500 });
  }
}
