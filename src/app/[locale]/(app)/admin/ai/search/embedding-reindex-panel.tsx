"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  compareAssignedToCurrent,
  type CurrentEmbeddingIndex,
} from "@/lib/ai/embedding-assignment";
import { dimensionForModel } from "@/lib/ai/embedding-model-dimensions";

interface ReindexStatus {
  running: boolean;
  phase: "idle" | "kb" | "documents" | "media" | "done" | "error";
  total: number;
  done: number;
  startedAt: string | null;
  finishedAt: string | null;
  model?: string;
  dimensions?: number;
  error?: string;
  current?: CurrentEmbeddingIndex | null;
}

const PHASE_LABELS: Record<ReindexStatus["phase"], string> = {
  idle: "Inactif",
  kb: "Base de connaissances",
  documents: "Documents",
  media: "Médias",
  done: "Terminé",
  error: "Erreur",
};

export function EmbeddingReindexPanel({
  assigned,
  providers,
}: {
  assigned: { providerId: string; model: string } | null;
  providers: Array<{ id: string; displayName: string }>;
}) {
  const [status, setStatus] = useState<ReindexStatus | null>(null);
  const [starting, setStarting] = useState(false);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/ai/embeddings/reindex");
      if (res.ok) setStatus(await res.json());
    } catch {
      // silently fail
    }
  }, []);

  // Chargement initial, et rechargement quand l'assignation enregistrée change.
  const assignedKey = `${assigned?.providerId ?? ""}|${assigned?.model ?? ""}`;
  useEffect(() => {
    fetchStatus();
  }, [fetchStatus, assignedKey]);

  // Polling tant qu'une réindexation est en cours.
  useEffect(() => {
    if (!status?.running) return;
    const t = setInterval(fetchStatus, 2000);
    return () => clearInterval(t);
  }, [status?.running, fetchStatus]);

  async function startReindex() {
    setStarting(true);
    try {
      await fetch("/api/admin/ai/embeddings/reindex", { method: "POST" });
      await fetchStatus();
    } finally {
      setStarting(false);
    }
  }

  const running = status?.running ?? false;
  const progress =
    status && status.total > 0
      ? Math.round((status.done / status.total) * 100)
      : 0;

  const current: CurrentEmbeddingIndex | null = status?.current ?? null;
  const state = compareAssignedToCurrent(assigned, current);
  const providerName = (id: string | null | undefined) =>
    providers.find((p) => p.id === id)?.displayName ?? "fournisseur inconnu";
  const dimText = (n: number | null) =>
    n == null ? "dimension inconnue" : `${n} dimensions`;
  const assignedDim = assigned ? dimensionForModel(assigned.model) : null;

  return (
    <section>
      <h2 className="text-xl font-bold mb-4">Embeddings et réindexation</h2>

      <div className="rounded-lg border p-4 space-y-4">
        <div className="space-y-1 text-sm" data-testid="embedding-models">
          {state === "unassigned" && (
            <div>
              <span className="text-muted-foreground">Modèle assigné : </span>
              <span>Aucun</span>
            </div>
          )}
          {state === "same" && assigned && current && (
            <div>
              <span className="text-muted-foreground">Modèle actif : </span>
              <span className="font-mono">{assigned.model}</span> (
              {providerName(assigned.providerId)}), {dimText(current.dimensions)}
            </div>
          )}
          {(state === "different" || state === "no-index") && assigned && (
            <div>
              <span className="text-muted-foreground">Modèle assigné : </span>
              <span className="font-mono">{assigned.model}</span> (
              {providerName(assigned.providerId)}), {dimText(assignedDim)}
            </div>
          )}
          {(state === "different" || state === "no-index") && (
            <div>
              <span className="text-muted-foreground">Index actuel : </span>
              {current ? (
                <>
                  <span className="font-mono">{current.model}</span> (
                  {providerName(current.providerId)}),{" "}
                  {dimText(current.dimensions)}
                </>
              ) : (
                <span>Aucun index</span>
              )}
            </div>
          )}
        </div>

        {(state === "different" || state === "no-index") && (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
          >
            <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
            <p>
              Réindexation nécessaire pour appliquer le nouveau modèle. Pendant
              l&apos;opération, la recherche bascule en mode mots-clés.
            </p>
          </div>
        )}

        {/* Progression */}
        {status && status.phase !== "idle" && (
          <div className="space-y-1 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">
                Phase : {PHASE_LABELS[status.phase]}
                {(status.phase === "documents" || status.phase === "media") &&
                  ` (${status.done}/${status.total})`}
              </span>
              {(status.phase === "documents" || status.phase === "media") && (
                <span className="font-mono text-xs text-muted-foreground">
                  {progress}%
                </span>
              )}
            </div>
            {(status.phase === "documents" || status.phase === "media") && (
              <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-primary transition-all"
                  style={{ width: `${progress}%` }}
                />
              </div>
            )}
            {status.phase === "error" && status.error && (
              <p className="text-destructive">{status.error}</p>
            )}
          </div>
        )}

        {/* Action */}
        <div className="flex items-center gap-3">
          <Button onClick={startReindex} disabled={running || starting}>
            {running || starting ? (
              <Loader2 className="h-4 w-4 animate-spin mr-1" />
            ) : (
              <RefreshCw className="h-4 w-4 mr-1" />
            )}
            {running
              ? "Réindexation en cours…"
              : state === "no-index"
                ? "Indexer"
                : "Réindexer maintenant"}
          </Button>
        </div>
      </div>
    </section>
  );
}

