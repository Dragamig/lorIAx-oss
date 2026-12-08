import { hkdfSync } from "crypto";

/** Usages d'un jeton WebSocket : chacun a sa clé dérivée et son audience. */
export type WsTokenAudience = "collab" | "chat";

export const WS_TOKEN_TYP = "ws+jwt";

/** Clé HKDF-SHA256 propre à l'usage : un jeton collab ne vaut rien sur le canal chat. */
export function wsTokenKey(secret: string, audience: WsTokenAudience): Uint8Array {
  return new Uint8Array(hkdfSync("sha256", secret, "", `ws-${audience}`, 32));
}
