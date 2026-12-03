"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { useTranslations } from "next-intl";
import { Layers, Loader2, Plus, RefreshCw, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import { Link } from "@/i18n/routing";
import { useUnsavedChangesGuard } from "@/hooks/use-unsaved-changes-guard";
import { UnsavedChangesDialog } from "@/components/admin/unsaved-changes-dialog";
import { AdminSaveBar } from "@/components/admin/floating-save-button";
import {
  AI_USAGE_LABELS,
  AI_USAGE_TYPES_ASSIGNABLE,
  AI_USAGE_DESCRIPTIONS,
} from "@/lib/ai/usage-labels";
import { submitAssignment } from "@/lib/ai/assignment-form";
import {
  buildPristine,
  toDraft,
  countDirty,
  isRowDirty,
  dirtyUsages,
  applySavedRows,
  resetRow,
  resetAll,
  validateDraft,
  type AssignmentDraft,
  type DraftMap,
  type SaveResult,
} from "@/lib/ai/assignment-drafts";
import { CreationUsageFallback } from "../providers/creation-usage-fallback";
import { useAiProviders } from "../providers/_lib/use-ai-providers";
import { AssignmentRow, type RowStatus } from "./assignment-row";

interface Assignment {
  id: string;
  usageType: string;
  providerId: string;
  model: string;
  fallbackProviderId: string | null;
  fallbackModel: string | null;
  timeoutSeconds: number;
  maxRetries: number;
  isEnabled: boolean;
}

// Une ligne d'affectation par usage réellement résolu via le résolveur par
// usage. La liste vit dans `@/lib/ai/usage-labels` pour qu'un usage ajouté à
// l'énumération ne puisse plus être oublié ici (test de complétude).
const USAGE_TYPES = AI_USAGE_TYPES_ASSIGNABLE.map((value) => ({
  value,
  label: AI_USAGE_LABELS[value],
  description: AI_USAGE_DESCRIPTIONS[value],
}));

function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const tp = useTranslations("admin.ai.pages");
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3"
    >
      <p className="text-sm text-foreground">{message}</p>
      <Hint label={tp("retryHint")}>
        <Button type="button" variant="outline" onClick={onRetry} aria-label={tp("retry")}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          {tp("retry")}
        </Button>
      </Hint>
    </div>
  );
}

export default function AdminAiUsagePage() {
  const tu = useTranslations("admin.ai.pages.usage");
  const tpr = useTranslations("admin.ai.pages.providers");
  const { providers, status: providersStatus, reload: reloadProviders } = useAiProviders();
  // Brouillons d'assignation : pristine = dernier état connu du serveur,
  // drafts = saisie en cours, rowStatus = erreur d'enregistrement par usage.
  const [pristine, setPristine] = useState<DraftMap>({});
  const pristineRef = useRef<DraftMap>({});
  pristineRef.current = pristine;
  const [drafts, setDrafts] = useState<DraftMap>({});
  const [rowStatus, setRowStatus] = useState<Record<string, RowStatus>>({});
  const [savingAssignments, setSavingAssignments] = useState(false);
  // Résultat du dernier test par ligne (effacé à la prochaine modification).
  const [rowTest, setRowTest] = useState<
    Record<string, "testing" | "ok" | "fail">
  >({});
  const { data: session } = useSession();
  const isSuperAdmin =
    (session?.user as { globalRole?: string } | undefined)?.globalRole ===
    "super_admin";
  const [assignmentsStatus, setAssignmentsStatus] = useState<"loading" | "ready" | "error">("loading");
  const [nonce, setNonce] = useState(0);

  // Chargement initial uniquement : alimente pristine et drafts une fois. Une
  // lecture en échec n'offre aucune ligne à l'édition.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/admin/ai/assignments");
        if (!res.ok) throw new Error(String(res.status));
        const rows = (await res.json()) as Assignment[];
        if (cancelled) return;
        const base = buildPristine(rows);
        setPristine(base);
        setDrafts(base);
        setAssignmentsStatus("ready");
      } catch {
        if (cancelled) return;
        setPristine({});
        setDrafts({});
        setAssignmentsStatus("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [nonce]);

  const reloadAll = useCallback(() => {
    setAssignmentsStatus("loading");
    setNonce((n) => n + 1);
    reloadProviders();
  }, [reloadProviders]);

  // --- Assignments ---

  function getDraft(usageType: string): AssignmentDraft {
    return drafts[usageType] ?? pristine[usageType] ?? toDraft();
  }

  function changeDraft(usageType: string, next: AssignmentDraft) {
    setDrafts((prev) => ({ ...prev, [usageType]: next }));
    setRowTest((prev) => {
      if (!prev[usageType]) return prev;
      const { [usageType]: _removed, ...rest } = prev;
      return rest;
    });
    setRowStatus((prev) =>
      prev[usageType]?.state === "error"
        ? { ...prev, [usageType]: { state: "idle" } }
        : prev
    );
  }

  function cancelRow(usageType: string) {
    setDrafts((prev) => resetRow(pristine, prev, usageType));
    setRowStatus((prev) => ({ ...prev, [usageType]: { state: "idle" } }));
  }

  function cancelAll() {
    setDrafts((prev) => resetAll(pristine, prev));
    setRowStatus({});
  }

  // Annulation d'une ligne avec retour arrière possible via le toast.
  function cancelRowWithUndo(usageType: string, label: string) {
    const snapshot = drafts[usageType];
    const pristineAtCancel = pristine[usageType];
    cancelRow(usageType);
    toast(`Modifications de la ligne ${label} annulées`, {
      action: {
        label: "Annuler",
        onClick: () => {
          // Un enregistrement intermediaire rend l'instantane perime.
          if (snapshot && pristineRef.current[usageType] === pristineAtCancel)
            setDrafts((prev) => ({ ...prev, [usageType]: snapshot }));
        },
      },
    });
  }

  function cancelAllWithUndo() {
    const snapshot = drafts;
    const pristineAtCancel = pristine;
    cancelAll();
    toast("Toutes les modifications annulées", {
      action: {
        label: "Annuler",
        onClick: () =>
          setDrafts((prev) => {
            const next = { ...prev };
            for (const u of Object.keys(snapshot)) {
              if (pristineRef.current[u] === pristineAtCancel[u]) {
                next[u] = snapshot[u];
              }
            }
            return next;
          }),
      },
    });
  }

  // Teste le modèle du brouillon affiché, même non enregistré.
  async function testRow(usageType: string) {
    const d = getDraft(usageType);
    if (!d.providerId || !d.model.trim()) return;
    setRowTest((prev) => ({ ...prev, [usageType]: "testing" }));
    try {
      const res = await fetch("/api/admin/ai/providers/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId: d.providerId, model: d.model }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        latency?: number;
        response?: string;
        error?: string;
      };
      if (res.ok && data.success) {
        setRowTest((prev) => ({ ...prev, [usageType]: "ok" }));
        toast.success(`Connexion réussie : ${data.latency} ms`, {
          description: data.response || undefined,
        });
      } else {
        setRowTest((prev) => ({ ...prev, [usageType]: "fail" }));
        toast.error(data.error || "Le test du modèle a échoué.");
      }
    } catch {
      setRowTest((prev) => ({ ...prev, [usageType]: "fail" }));
      toast.error("Le serveur est injoignable : test impossible.");
    }
  }

  // Enregistre les lignes modifiées : un PUT par ligne, en parallèle.
  async function saveAll() {
    const usages = dirtyUsages(pristine, drafts);
    if (usages.length === 0) return true;
    const labelOf = (u: string) =>
      USAGE_TYPES.find((t) => t.value === u)?.label ?? u;

    let allOk = false;
    setSavingAssignments(true);
    const status: Record<string, RowStatus> = {};
    const toSend: string[] = [];
    for (const u of usages) {
      const check = validateDraft(drafts[u]);
      if (!check.valid) {
        status[u] = {
          state: "error",
          message: !drafts[u].providerId.trim()
            ? "Aucun fournisseur choisi."
            : "Aucun modèle choisi.",
        };
      } else {
        toSend.push(u);
      }
    }

    try {
      const settled = await Promise.allSettled(
        toSend.map(async (u): Promise<SaveResult> => {
          const sent = { ...drafts[u] };
          let errorMessage = "";
          const ok = await submitAssignment(
            labelOf(u),
            {
              usageType: u,
              providerId: sent.providerId || null,
              model: sent.model,
              fallbackProviderId: sent.fallbackProviderId || null,
              fallbackModel: sent.fallbackModel || null,
              timeoutSeconds: sent.timeoutSeconds,
              maxRetries: sent.maxRetries,
              isEnabled: sent.isEnabled,
            },
            {
              send: async (body) => {
                const res = await fetch("/api/admin/ai/assignments", {
                  method: "PUT",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(body),
                });
                return { ok: res.ok, status: res.status };
              },
              onError: (m) => {
                errorMessage = m;
              },
              onSuccess: () => {},
            }
          );
          if (!ok) status[u] = { state: "error", message: errorMessage };
          return { usageType: u, ok, sent };
        })
      );

      const results: SaveResult[] = settled.map((r, idx) => {
        if (r.status === "fulfilled") return r.value;
        const u = toSend[idx];
        status[u] = { state: "error", message: "Enregistrement impossible." };
        return { usageType: u, ok: false, sent: drafts[u] };
      });

      // Fusion locale : pas de nouveau fetch, les saisies en cours restent.
      setPristine((prev) => applySavedRows(prev, drafts, results));
      setRowStatus((prev) => {
        const next = { ...prev };
        for (const u of usages) next[u] = status[u] ?? { state: "idle" };
        return next;
      });

      const okCount = results.filter((r) => r.ok).length;
      const total = usages.length;
      const failed = usages.filter((u) => status[u]?.state === "error");
      allOk = failed.length === 0;
      if (failed.length === 0) {
        toast.success(
          `${okCount} assignation${okCount > 1 ? "s" : ""} enregistrée${okCount > 1 ? "s" : ""}`
        );
      } else if (okCount === 0) {
        toast.error("Aucune assignation enregistrée", {
          description: failed.map(labelOf).join(", "),
        });
      } else {
        toast.error(`${okCount} sur ${total} enregistrées`, {
          description: failed.map(labelOf).join(", "),
        });
      }
    } finally {
      setSavingAssignments(false);
    }
    return allOk;
  }

  const dirtyCount = countDirty(pristine, drafts);
  const guard = useUnsavedChangesGuard(dirtyCount > 0);

  // Ctrl+S / Cmd+S : enregistre les assignations modifiées.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "s") return;
      if (dirtyCount === 0) return;
      e.preventDefault();
      if (!savingAssignments) void saveAll();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // --- Render ---

  const heading = (
    <div className="flex items-center gap-2">
      <Layers className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
      <h2 className="text-lg font-semibold text-foreground">{tu("title")}</h2>
    </div>
  );

  if (providersStatus === "loading" || assignmentsStatus === "loading") {
    return (
      <div className="space-y-4" role="status" aria-live="polite">
        {heading}
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-hidden="true" />
      </div>
    );
  }

  if (providersStatus === "error" || assignmentsStatus === "error") {
    return (
      <div className="space-y-4">
        {heading}
        <LoadError
          message={providersStatus === "error" ? tpr("loadError") : tu("assignmentsLoadError")}
          onRetry={reloadAll}
        />
      </div>
    );
  }

  const noActiveProvider = !providers.some((p) => p.isEnabled);
  const hasAssignments = Object.keys(pristine).length > 0;

  const noProvidersNotice = (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-6">
      <p className="text-sm text-muted-foreground">{tu("noProviders")}</p>
      <Hint label={tu("noProvidersAction")}>
        <Link
          href="/admin/ai/providers"
          aria-label={tu("noProvidersAction")}
          className="inline-flex h-9 items-center gap-1 rounded-md border px-3 text-sm font-medium hover:bg-accent"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          {tu("noProvidersAction")}
        </Link>
      </Hint>
    </div>
  );

  // Sans fournisseur actif ni assignation, rien à éditer. Avec des assignations existantes,
  // le tableau reste affiché pour les modifier ou les retirer.
  if (noActiveProvider && !hasAssignments) {
    return (
      <div className="space-y-4">
        {heading}
        {noProvidersNotice}
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-24">
      {noActiveProvider && noProvidersNotice}
      <section>
        <AdminSaveBar
          title="Assignation modèle par usage"
          onSave={saveAll}
          saving={savingAssignments}
          isDirty={dirtyCount > 0}
          pendingLabel={`${dirtyCount} modification${dirtyCount > 1 ? "s" : ""} non enregistrée${dirtyCount > 1 ? "s" : ""}`}
          disabledHint="Aucune modification à enregistrer"
          className="mb-4"
        >
          {dirtyCount > 0 && (
            <Hint label="Annuler toutes les modifications non enregistrées">
              <Button
                variant="outline"
                onClick={cancelAllWithUndo}
                disabled={savingAssignments}
                aria-label="Tout annuler"
              >
                <Undo2 className="h-4 w-4 mr-2" aria-hidden="true" />
                Tout annuler
              </Button>
            </Hint>
          )}
        </AdminSaveBar>
        <UnsavedChangesDialog
          open={guard.confirmOpen}
          onStay={guard.cancelLeave}
          onLeave={guard.confirmLeave}
          onSaveAndLeave={async () => {
            if (await saveAll()) guard.confirmLeave();
            else guard.cancelLeave();
          }}
        />

        <div className="rounded-lg border overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-4 py-3 text-left font-medium">Usage</th>
                <th className="px-4 py-3 text-left font-medium">
                  Fournisseur principal
                </th>
                <th className="px-4 py-3 text-left font-medium">Modèle</th>
                <th className="px-4 py-3 text-left font-medium">
                  Fallback fournisseur
                </th>
                <th className="px-4 py-3 text-left font-medium">
                  Fallback modèle
                </th>
                <th className="px-4 py-3 text-left font-medium">Timeout</th>
                <th className="px-4 py-3 text-center font-medium">Actif</th>
                <th className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {USAGE_TYPES.map((ut) => (
                <AssignmentRow
                  key={ut.value}
                  usageType={ut.value}
                  label={ut.label}
                  description={ut.description}
                  providers={providers}
                  value={getDraft(ut.value)}
                  onChange={(next) => changeDraft(ut.value, next)}
                  status={rowStatus[ut.value]}
                  dirty={isRowDirty(pristine[ut.value], drafts[ut.value])}
                  testState={rowTest[ut.value]}
                  isSuperAdmin={isSuperAdmin}
                  onTest={() => testRow(ut.value)}
                  onCancel={() => cancelRowWithUndo(ut.value, ut.label)}
                  extra={
                    ut.value === "creation" ? (
                      <CreationUsageFallback
                        assigned={pristine.creation}
                        onRemoved={() => {
                          setPristine((prev) => {
                            const { creation: _c, ...rest } = prev;
                            return rest;
                          });
                          setDrafts((prev) => {
                            const { creation: _c, ...rest } = prev;
                            return rest;
                          });
                        }}
                        onRestored={(previous) => {
                          setPristine((prev) => ({ ...prev, creation: previous }));
                          setDrafts((prev) => {
                            const { creation: _c, ...rest } = prev;
                            return rest;
                          });
                        }}
                      />
                    ) : undefined
                  }
                />
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
