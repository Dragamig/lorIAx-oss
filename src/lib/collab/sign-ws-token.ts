import { SignJWT } from "jose";
import type { SessionUser } from "@/types";
import { WS_TOKEN_TYP, wsTokenKey, type WsTokenAudience } from "./ws-token-keys";

/**
 * Point unique de signature d'un jeton WebSocket (collaboration, chat, ...).
 *
 * R17 : le serveur refuse tout jeton sans `sid` (session d'authentification).
 * Le `sid` est lu ici sur l'utilisateur de session : un appelant ne peut donc
 * plus l'oublier. Renvoie `null` si la session n'en porte pas (jeton de session
 * antérieur à auth_sessions : il faut se reconnecter).
 */
export async function signWsToken(
  user: SessionUser,
  opts: { orgId: string; expiresIn: string; audience: WsTokenAudience }
): Promise<string | null> {
  const sid = (user as { sid?: string }).sid;
  if (!sid) return null;
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("NEXTAUTH_SECRET est obligatoire pour signer les tokens WebSocket");

  return new SignJWT({
    id: user.id,
    email: user.email,
    name: user.name,
    globalRole: user.globalRole,
    avatarUrl: user.avatarUrl ?? null,
    orgId: opts.orgId,
    sid,
  })
    .setProtectedHeader({ alg: "HS256", typ: WS_TOKEN_TYP })
    .setAudience(opts.audience)
    .setIssuedAt()
    .setExpirationTime(opts.expiresIn)
    .sign(wsTokenKey(secret, opts.audience));
}
