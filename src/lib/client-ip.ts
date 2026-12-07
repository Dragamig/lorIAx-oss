/**
 * Extraction de l'adresse cliente depuis `x-forwarded-for` (ASVS V4.1.3,
 * V15.3.4). Module sans dépendance, utilisable aussi par le proxy Edge.
 *
 * Lit l'entrée à la position `TRUSTED_PROXY_COUNT` depuis la DROITE : seules
 * les entrées ajoutées par l'infrastructure sont dignes de foi. Si l'en-tête
 * compte moins d'entrées que de proxys de confiance, il a été forgé ou la
 * chaîne est incomplète : retourne `null`, jamais l'entrée de gauche fournie
 * par le client.
 */
export function trustedProxyCount(): number {
  const n = parseInt(process.env.TRUSTED_PROXY_COUNT ?? "1", 10);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

export function clientIpFromHeaders(headers: Headers): string | null {
  const forwarded = headers.get("x-forwarded-for");
  if (!forwarded) return null;
  const ips = forwarded.split(",").map((ip) => ip.trim());
  const index = ips.length - trustedProxyCount();
  if (index < 0) return null;
  return ips[index] || null;
}
