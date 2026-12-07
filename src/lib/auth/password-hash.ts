import { createHash, randomBytes } from "crypto";
import bcrypt from "bcryptjs";

/**
 * Hachage des mots de passe (V6.2.2, V6.2.8, V6.2.9, V11.4.2).
 *
 * bcrypt ignore tout au-delà de 72 octets et s'arrête à un octet nul. On
 * pré-hache donc le mot de passe en SHA-256, encodé en base64 (44 caractères
 * sans octet nul), puis on applique bcrypt : le mot de passe entier compte.
 *
 * Format stocké : `$sha256-bcrypt$` suivi du haché bcrypt (`$2b$12$...`).
 * Les anciens hachés bcrypt purs (`$2a$`, `$2b$`, `$2y$`) restent vérifiables ;
 * `needsRehash` signale ceux à remplacer à la prochaine connexion réussie.
 */
export const PASSWORD_HASH_COST = 12;
export const PASSWORD_HASH_PREFIX = "$sha256-bcrypt$";

function prehash(password: string): string {
  return createHash("sha256").update(password, "utf8").digest("base64");
}

export async function hashPassword(password: string): Promise<string> {
  return PASSWORD_HASH_PREFIX + (await bcrypt.hash(prehash(password), PASSWORD_HASH_COST));
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (typeof password !== "string" || typeof stored !== "string" || stored.length === 0) {
    return false;
  }
  try {
    if (stored.startsWith(PASSWORD_HASH_PREFIX)) {
      return await bcrypt.compare(prehash(password), stored.slice(PASSWORD_HASH_PREFIX.length));
    }
    // Ancien format : bcrypt pur sur le mot de passe brut.
    return await bcrypt.compare(password, stored);
  } catch {
    return false;
  }
}

/** Vrai pour un ancien haché bcrypt pur, ou un coût inférieur au coût courant. */
export function needsRehash(stored: string): boolean {
  if (!stored.startsWith(PASSWORD_HASH_PREFIX)) return true;
  const m = /^\$2[aby]\$(\d{2})\$/.exec(stored.slice(PASSWORD_HASH_PREFIX.length));
  if (!m) return true;
  return Number(m[1]) < PASSWORD_HASH_COST;
}

/**
 * Haché factice au format et au coût courants, calculé une fois au chargement.
 * Sert à égaliser le temps de réponse quand aucun haché réel n'est vérifiable
 * (compte inconnu, sans mot de passe local) : pas d'oracle temporel d'existence.
 */
let dummyHashPromise: Promise<string> | null = null;
function getDummyHash(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword(`dummy-${randomBytes(16).toString("hex")}`).catch(
      () => PASSWORD_HASH_PREFIX + "$2b$12$C6UzMDM.H6dfI/f/IKcEeO5Vh8bM5l3m5oYb3mXkq1dZ2S3p0W7e6",
    );
  }
  return dummyHashPromise;
}
void getDummyHash();

/** Exécute une vérification complète contre le haché factice ; rend toujours false. */
export async function verifyDummyPassword(password: string): Promise<false> {
  await verifyPassword(typeof password === "string" ? password : "", await getDummyHash());
  return false;
}
