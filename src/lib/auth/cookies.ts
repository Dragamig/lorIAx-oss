/**
 * Nom et attributs du cookie de session (ASVS V3.3.1, V3.3.3).
 * Source unique : lue par NextAuth, proxy.ts (Edge) et le hook commercial.
 * N'importe rien de Node : utilisable en Edge.
 *
 * - `Secure` suit le protocole réel (NEXTAUTH_URL en https), pas NODE_ENV.
 * - `__Host-` (Secure, Path=/, sans Domain) en https mono-domaine.
 * - Domaine partagé (NEXTAUTH_COOKIE_DOMAIN) : `__Secure-` (Domain interdit avec `__Host-`).
 *   Exception de conception V3.3.3 : `__Host-` interdit l'attribut Domain (RFC 6265bis),
 *   or le SaaS partage la session entre sous-domaines d'organisation (app.example.org <->
 *   chloe.example.org). NextAuth n'impose rien : le nom vient de `cookies.sessionToken.name`.
 *   Seul un cookie de session par sous-domaine lèverait l'exception (basculer d'org
 *   demanderait alors une nouvelle authentification).
 * - http (dev local) : aucun préfixe, il exige Secure.
 */

const BASE_NAME = "next-auth.session-token";

export function cookieSecure(): boolean {
  try {
    return new URL(process.env.NEXTAUTH_URL ?? "").protocol === "https:";
  } catch {
    return false;
  }
}

export function sessionCookieDomain(): string | undefined {
  return process.env.NEXTAUTH_COOKIE_DOMAIN || undefined;
}

export function sessionCookieName(): string {
  if (!cookieSecure()) return BASE_NAME;
  return sessionCookieDomain() ? `__Secure-${BASE_NAME}` : `__Host-${BASE_NAME}`;
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: cookieSecure(),
    domain: sessionCookieDomain(),
  };
}
