"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ArrowRight, ArrowUpDown, Loader2, RefreshCw, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import { Link } from "@/i18n/routing";
import { AiSettingsFrame } from "../_lib/ai-settings-frame";
import { DEFAULT_RERANK, Toggle, type RerankSettingsForm } from "../_lib/ai-settings-shared";
import { useAiSettingsSlice } from "../_lib/use-ai-settings-slice";
import { useAiProviders } from "../providers/_lib/use-ai-providers";
import { EmbeddingReindexPanel } from "./embedding-reindex-panel";

interface AssignmentLite {
  usageType?: string;
  providerId?: string | null;
  model?: string | null;
  isEnabled?: boolean;
}

function selectRerank(raw: Record<string, unknown>): RerankSettingsForm {
  return { ...DEFAULT_RERANK, ...((raw.rerank ?? {}) as Partial<RerankSettingsForm>) };
}

export default function AdminAiSearchPage() {
  const tp = useTranslations("admin.ai.pages");
  const ts = useTranslations("admin.ai.pages.search");
  const tu = useTranslations("admin.ai.pages.usage");

  // Seule clé écrite : rerank.
  const slice = useAiSettingsSlice<RerankSettingsForm>({
    select: selectRerank,
    toPayload: (v) => ({ rerank: v }),
  });
  const rerank = slice.value;

  const { providers } = useAiProviders();
  const [assignments, setAssignments] = useState<AssignmentLite[]>([]);
  const [assignmentsStatus, setAssignmentsStatus] = useState<"loading" | "ready" | "error">("loading");
  const [nonce, setNonce] = useState(0);
  const reloadAssignments = useCallback(() => {
    setAssignmentsStatus("loading");
    setNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/admin/ai/assignments");
        if (!res.ok) throw new Error(String(res.status));
        const list = (await res.json()) as AssignmentLite[];
        if (cancelled) return;
        setAssignments(Array.isArray(list) ? list : []);
        setAssignmentsStatus("ready");
      } catch {
        if (cancelled) return;
        setAssignments([]);
        setAssignmentsStatus("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [nonce]);

  const embeddingsRow = assignments.find((a) => a.usageType === "embeddings");
  const assignedEmbeddings =
    embeddingsRow?.providerId && embeddingsRow.model
      ? { providerId: embeddingsRow.providerId, model: embeddingsRow.model }
      : null;
  const rerankRow = assignments.find((a) => a.usageType === "rerank");
  // Sans lecture des assignations, aucun avertissement trompeur.
  const rerankAssigned =
    assignmentsStatus !== "ready" || !!(rerankRow?.isEnabled && rerankRow.providerId && rerankRow.model);

  return (
    <div className="space-y-8 pb-24">
      <AiSettingsFrame
        title={ts("title")}
        icon={Search}
        status={slice.status}
        onRetry={slice.reload}
        isDirty={slice.isDirty}
        saving={slice.saving}
        onSave={slice.save}
        onDiscard={slice.discard}
      >
        {rerank && (
          <div className="rounded-lg border bg-card p-6 space-y-6">
            <div className="flex items-center gap-2">
              <ArrowUpDown className="h-5 w-5 text-sky-500" aria-hidden="true" />
              <h3 className="text-lg font-semibold">Reclassement des recherches</h3>
            </div>

            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium">Activer le reclassement</p>
                <p className="text-xs text-muted-foreground">
                  Un modèle de reclassement relit les résultats candidats et les réordonne par pertinence réelle.
                  Ajoute environ 200 ms par recherche.
                </p>
              </div>
              <Toggle
                label="Activer le reclassement"
                checked={rerank.enabled}
                onChange={(val) => slice.setValue((prev) => ({ ...prev, enabled: val }))}
              />
            </div>

            <div className="space-y-3 pl-1">
              {(
                [
                  { key: "chat", label: "Chat sur documents" },
                  { key: "help", label: "Assistant d'aide" },
                  { key: "search", label: "Recherche générale" },
                ] as const
              ).map(({ key, label }) => (
                <div key={key} className="flex items-center justify-between">
                  <span className={`text-sm ${rerank.enabled ? "" : "text-muted-foreground"}`}>{label}</span>
                  <Toggle
                    label={label}
                    checked={rerank[key]}
                    onChange={(val) => slice.setValue((prev) => ({ ...prev, [key]: val }))}
                    disabled={!rerank.enabled}
                  />
                </div>
              ))}
            </div>

            {rerank.enabled && !rerankAssigned && (
              <div className="flex items-start gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-4">
                <AlertTriangle
                  className="h-5 w-5 flex-shrink-0 text-amber-600 dark:text-amber-400"
                  aria-hidden="true"
                />
                <div className="space-y-2">
                  <p className="text-sm font-medium">Aucun modèle de reclassement assigné</p>
                  <p className="text-xs text-muted-foreground">
                    Le reclassement restera inactif tant qu&apos;aucun modèle n&apos;est assigné à l&apos;usage
                    « Reclassement des recherches » : rien ne réordonnera les résultats.
                  </p>
                  <Link
                    href="/admin/ai/usage"
                    className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    Assigner un modèle de reclassement
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </div>
            )}
          </div>
        )}
      </AiSettingsFrame>

      {assignmentsStatus === "loading" && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status" aria-live="polite">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {tp("loading")}
        </div>
      )}
      {assignmentsStatus === "error" && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3"
        >
          <p className="text-sm text-foreground">{tu("assignmentsLoadError")}</p>
          <Hint label={tp("retryHint")}>
            <Button type="button" variant="outline" onClick={reloadAssignments} aria-label={tp("retry")}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              {tp("retry")}
            </Button>
          </Hint>
        </div>
      )}
      {assignmentsStatus === "ready" && (
        <EmbeddingReindexPanel assigned={assignedEmbeddings} providers={providers} />
      )}
    </div>
  );
}
