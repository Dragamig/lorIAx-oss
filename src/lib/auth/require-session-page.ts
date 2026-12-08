import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { safeCallbackUrl } from "@/lib/auth/safe-callback-url";

/**
 * Garde des pages authentifiées `(app)`. Le proxy (Edge, sans base) ne voit que le
 * cookie JWT : une session révoquée, expirée par inactivité ou sans `sid` le passe,
 * puis `auth()` rend null. Sans cette garde, les pages d'espace affichaient un faux
 * « espace non trouvé ». Ici : redirection vers la connexion (non connecté), alors
 * qu'un utilisateur connecté sans accès garde son 404 muet.
 * Un enrôlement MFA requis n'est pas une absence de session : le proxy gère ce cas.
 */
export async function redirectToLoginIfNoSession(locale: string): Promise<void> {
  const session = await auth();
  if (session?.user) return;
  const h = await headers();
  const path = safeCallbackUrl(h.get("x-pathname"));
  const target = path === "/" ? "" : `?callbackUrl=${encodeURIComponent(path)}`;
  redirect(`/${locale}/login${target}`);
}
