"use client";

import { useCallback, useEffect, useState } from "react";

export interface Provider {
  id: string;
  name: string;
  displayName: string;
  connectorType: "anthropic" | "openai_compatible" | "mistral";
  apiBaseUrl: string | null;
  defaultModel: string | null;
  isEnabled: boolean;
  isDefault: boolean;
  pricing: { input_cost_per_1k?: number; output_cost_per_1k?: number } | null;
  icon: string | null;
  color: string | null;
  /** Nature : « local » = le contenu reste sur l'infrastructure. */
  locality: "local" | "cloud";
  config: Record<string, unknown> | null;
  createdAt: string;
}

export interface UseAiProviders {
  providers: Provider[];
  status: "loading" | "ready" | "error";
  /** Relit la liste. Après une première lecture réussie, la liste reste affichée pendant la relecture. */
  reload: () => void;
}

const PROVIDERS_URL = "/api/admin/ai/providers";

/**
 * Lecture de la liste des fournisseurs IA. Une lecture en échec laisse la liste
 * vide avec le statut `error` : aucun écran ne doit offrir à l'édition une
 * liste qu'il n'a pas pu lire.
 */
export function useAiProviders(): UseAiProviders {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [status, setStatus] = useState<UseAiProviders["status"]>("loading");
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(PROVIDERS_URL);
        if (!res.ok) throw new Error(String(res.status));
        const list = (await res.json()) as Provider[];
        if (cancelled) return;
        setProviders(Array.isArray(list) ? list : []);
        setStatus("ready");
      } catch {
        if (cancelled) return;
        setProviders([]);
        setStatus("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [nonce]);

  const reload = useCallback(() => {
    // Après une erreur, on repasse en chargement ; après un succès, relecture silencieuse.
    setStatus((s) => (s === "error" ? "loading" : s));
    setNonce((n) => n + 1);
  }, []);

  return { providers, status, reload };
}
