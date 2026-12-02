"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PROPOSALS_CHANGED_EVENT } from "@/lib/ai/proposals-events";

/**
 * Nombre de propositions en attente : lu sur évènement, jamais périodiquement,
 * et seulement quand Cinder est actif. Une réponse périmée (une lecture plus
 * récente a été lancée depuis) est ignorée ; un échec réseau garde la valeur.
 */
export function usePendingProposals(enabled: boolean): { count: number; refresh(): void } {
  const [count, setCount] = useState(0);
  const alive = useRef(true);
  const seq = useRef(0);
  const enabledRef = useRef(enabled);
  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  const refresh = useCallback(() => {
    if (!enabledRef.current) return;
    const mine = ++seq.current;
    void (async () => {
      try {
        const res = await fetch("/api/ai/proposals?status=pending");
        if (!res.ok) return;
        const data = (await res.json()) as { proposals?: unknown[] };
        if (alive.current && mine === seq.current && Array.isArray(data.proposals)) setCount(data.proposals.length);
      } catch {
        // le compteur garde sa valeur, aucune erreur affichée
      }
    })();
  }, []);

  useEffect(() => {
    alive.current = true;
    if (!enabled) {
      seq.current += 1;
      setCount(0);
      return () => {
        alive.current = false;
      };
    }
    refresh();
    window.addEventListener(PROPOSALS_CHANGED_EVENT, refresh);
    return () => {
      alive.current = false;
      window.removeEventListener(PROPOSALS_CHANGED_EVENT, refresh);
    };
  }, [enabled, refresh]);

  return { count, refresh };
}
