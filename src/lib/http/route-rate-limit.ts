import { NextResponse } from "next/server";
import { checkRateLimitAsync } from "@/lib/rate-limit";

interface Limit {
  maxRequests: number;
  windowMs: number;
}

/**
 * Plafond de débit par utilisateur et par route (ASVS V2.4.1). Renvoie une
 * réponse 429 avec `Retry-After` quand le plafond est atteint, sinon `null`.
 */
export async function limitUserRoute(
  route: string,
  userId: string,
  limit: Limit,
): Promise<NextResponse | null> {
  const res = await checkRateLimitAsync(`${route}:${userId}`, limit);
  if (res.success) return null;
  const retry = Math.max(1, Math.ceil((res.resetAt - Date.now()) / 1000));
  return NextResponse.json(
    { error: "Trop de requêtes, réessayez plus tard" },
    { status: 429, headers: { "Retry-After": String(retry) } },
  );
}
