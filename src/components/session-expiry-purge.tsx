"use client";

import { useEffect, useRef } from "react";
import { useSession } from "next-auth/react";
import { toast } from "sonner";
import { clearClientData, hasUnsyncedWork } from "@/lib/offline/clear-client-data";

const CONFIRM_TIMEOUT_MS = 10_000;

/**
 * next-auth rend une session nulle sur toute erreur de GET /api/auth/session
 * (réseau coupé, 502 pendant un redéploiement). Seule une réponse 2xx dont le
 * corps JSON est nul, navigateur en ligne, prouve que le serveur a mis fin à la session.
 */
async function serverConfirmsSessionEnded(): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  try {
    const res = await fetch("/api/auth/session", {
      cache: "no-store",
      credentials: "same-origin",
      signal: AbortSignal.timeout(CONFIRM_TIMEOUT_MS),
    });
    if (!res.ok) return false;
    const body: unknown = await res.json();
    return body === null || (typeof body === "object" && Object.keys(body as object).length === 0);
  } catch {
    return false;
  }
}

/**
 * Purge le stockage client quand la session passe de authenticated à
 * unauthenticated sans déconnexion volontaire (expiration, révocation, reset MFA).
 * Un visiteur jamais connecté n'est pas concerné.
 */
export function SessionExpiryPurge() {
  const { status } = useSession();
  const wasAuthenticated = useRef(false);

  useEffect(() => {
    if (status === "authenticated") {
      wasAuthenticated.current = true;
      return;
    }
    if (status !== "unauthenticated" || !wasAuthenticated.current) return;
    void (async () => {
      if (!(await serverConfirmsSessionEnded())) return;
      wasAuthenticated.current = false;
      const unsynced = await hasUnsyncedWork();
      await clearClientData();
      if (unsynced) {
        toast.warning("Session expirée : des modifications non synchronisées ont été effacées", {
          duration: Infinity,
        });
      }
    })();
  }, [status]);

  return null;
}
