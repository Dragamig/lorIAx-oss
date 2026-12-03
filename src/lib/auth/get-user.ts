import { auth } from "@/lib/auth";
import type { SessionUser } from "@/types";

export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await auth();
  if (!session?.user) return null;
  // Enrôlement MFA obligatoire (V6.3.3) : fail-closed hors routes MFA, qui lisent auth() directement.
  if ((session.user as { mfaEnrollRequired?: boolean }).mfaEnrollRequired) return null;
  return session.user as SessionUser;
}

export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new Error("Non authentifié");
  return user;
}
