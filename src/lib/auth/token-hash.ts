import { createHash } from "crypto";

/**
 * Haché SHA-256 (hexadécimal) d'un jeton à usage unique. Les jetons de 256 bits
 * tirés au hasard n'ont pas besoin d'un haché lent : seul le haché est stocké,
 * le jeton brut ne vit que dans le lien envoyé.
 */
export function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}
