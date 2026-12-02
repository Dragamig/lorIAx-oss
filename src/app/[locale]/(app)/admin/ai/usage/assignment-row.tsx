"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Loader2, Undo2, Zap } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import type { AssignmentDraft } from "@/lib/ai/assignment-drafts";
import type { Provider } from "../providers/_lib/use-ai-providers";

export type RowStatus = { state: "idle" } | { state: "error"; message: string };

/** Ligne éditable d'un usage (brouillon, test, annulation). */
export function AssignmentRow({
  usageType,
  label,
  description,
  providers,
  value,
  onChange,
  status,
  dirty,
  testState,
  isSuperAdmin,
  onTest,
  onCancel,
  extra,
}: {
  extra?: ReactNode;
  usageType: string;
  label: string;
  description?: string;
  providers: Provider[];
  value: AssignmentDraft;
  onChange: (next: AssignmentDraft) => void;
  status?: RowStatus;
  dirty: boolean;
  testState?: "testing" | "ok" | "fail";
  isSuperAdmin: boolean;
  onTest: () => void;
  onCancel: () => void;
}) {
  // L'usage « rerank » a son propre catalogue de modèles (détection dédiée,
  // toujours non vide) : on l'ajoute en paramètre de requête plutôt que de
  // dupliquer les deux effets de chargement ci-dessous.
  const modelsQuery = usageType === "rerank" ? "?usage=rerank" : "";
  const {
    providerId,
    model,
    fallbackProviderId,
    fallbackModel,
    timeoutSeconds: timeout,
    isEnabled,
  } = value;
  // Modèles détectés par fournisseur sélectionné (pour les listes déroulantes).
  const [modelOptions, setModelOptions] = useState<string[]>([]);
  const [fallbackModelOptions, setFallbackModelOptions] = useState<string[]>(
    []
  );
  const patch = (p: Partial<AssignmentDraft>) => onChange({ ...value, ...p });

  // Charge les modèles disponibles du fournisseur principal (clé déchiffrée
  // côté serveur). Alimente la datalist du champ « Modèle ».
  useEffect(() => {
    if (!providerId) {
      setModelOptions([]);
      return;
    }
    let cancelled = false;
    fetch(`/api/admin/ai/providers/${providerId}/models${modelsQuery}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d?.models) setModelOptions(d.models);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [providerId, modelsQuery]);

  useEffect(() => {
    if (!fallbackProviderId) {
      setFallbackModelOptions([]);
      return;
    }
    let cancelled = false;
    fetch(`/api/admin/ai/providers/${fallbackProviderId}/models${modelsQuery}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d?.models) setFallbackModelOptions(d.models);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [fallbackProviderId, modelsQuery]);

  return (
    <tr className="border-b last:border-b-0">
      <td className="px-4 py-3 font-medium">
        <span className="inline-flex flex-wrap items-center gap-2">
          {label}
          {dirty && <Badge variant="secondary">Modifié</Badge>}
          {status?.state === "error" && (
            <Badge variant="destructive">Échec</Badge>
          )}
        </span>
        {description && (
          <p className="mt-1 text-xs font-normal text-muted-foreground">
            {description}
          </p>
        )}
        {extra}
        {status?.state === "error" && (
          <p role="alert" className="mt-1 text-xs font-normal text-destructive">
            {status.message}
          </p>
        )}
      </td>

      {/* Provider principal */}
      <td className="px-4 py-2">
        <select
          className="w-full rounded-md border bg-background px-2 py-1.5 text-sm"
          value={providerId}
          onChange={(e) => {
            patch({ providerId: e.target.value });
          }}
        >
          <option value="">Aucun fournisseur</option>
          {providers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.displayName}
            </option>
          ))}
        </select>
      </td>

      {/* Modèle */}
      <td className="px-4 py-2">
        {modelOptions.length > 0 ? (
          <select
            className="w-full rounded-md border bg-background px-2 py-1.5 text-sm"
            value={model}
            onChange={(e) => {
              patch({ model: e.target.value });
            }}
          >
            <option value="">Aucun modèle</option>
            {/* Garantit que la valeur enregistrée reste sélectionnable même
                si elle n'est plus dans la liste détectée. */}
            {model && !modelOptions.includes(model) && (
              <option value={model}>{model}</option>
            )}
            {modelOptions.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        ) : (
          <input
            className="w-full rounded-md border bg-background px-2 py-1.5 text-sm"
            value={model}
            onChange={(e) => {
              patch({ model: e.target.value });
            }}
            placeholder="gemma4:e4b"
          />
        )}
      </td>

      {/* Fallback provider */}
      <td className="px-4 py-2">
        <select
          className="w-full rounded-md border bg-background px-2 py-1.5 text-sm"
          value={fallbackProviderId}
          onChange={(e) => {
            patch({ fallbackProviderId: e.target.value });
          }}
        >
          <option value="">Aucun</option>
          {providers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.displayName}
            </option>
          ))}
        </select>
      </td>

      {/* Fallback modèle */}
      <td className="px-4 py-2">
        {fallbackModelOptions.length > 0 ? (
          <select
            className="w-full rounded-md border bg-background px-2 py-1.5 text-sm"
            value={fallbackModel}
            onChange={(e) => {
              patch({ fallbackModel: e.target.value });
            }}
          >
            <option value="">Aucun modèle</option>
            {fallbackModel && !fallbackModelOptions.includes(fallbackModel) && (
              <option value={fallbackModel}>{fallbackModel}</option>
            )}
            {fallbackModelOptions.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        ) : (
          <input
            className="w-full rounded-md border bg-background px-2 py-1.5 text-sm"
            value={fallbackModel}
            onChange={(e) => {
              patch({ fallbackModel: e.target.value });
            }}
            placeholder="Aucun"
          />
        )}
      </td>

      {/* Timeout */}
      <td className="px-4 py-2">
        <div className="flex items-center gap-1">
          <input
            type="number"
            min={5}
            max={300}
            className="w-20 rounded-md border bg-background py-1.5 pl-2 pr-1 text-sm text-right dark:[color-scheme:dark] [&::-webkit-inner-spin-button]:ml-1.5"
            value={timeout}
            onChange={(e) => {
              patch({ timeoutSeconds: parseInt(e.target.value) || 30 });
            }}
          />
          <span className="text-xs text-muted-foreground">s</span>
        </div>
      </td>

      {/* Toggle actif */}
      <td className="px-4 py-2 text-center">
        <button
          onClick={() => {
            patch({ isEnabled: !isEnabled });
          }}
          className={cn(
            "relative inline-flex h-5 w-9 items-center rounded-full transition-colors",
            isEnabled ? "bg-primary" : "bg-gray-300 dark:bg-gray-600"
          )}
        >
          <span
            className={cn(
              "inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform",
              isEnabled ? "translate-x-4.5" : "translate-x-0.5"
            )}
          />
        </button>
      </td>

      {/* Actions */}
      <td className="px-4 py-2">
        <div className="flex items-center justify-end gap-1">
          {testState === "ok" && (
            <span
              role="img"
              aria-label="Dernier test réussi"
              className="h-2 w-2 rounded-full bg-green-500"
            />
          )}
          {testState === "fail" && (
            <span
              role="img"
              aria-label="Dernier test en échec"
              className="h-2 w-2 rounded-full bg-red-500"
            />
          )}
          <Hint
            label={
              !isSuperAdmin
                ? "Réservé au super administrateur"
                : !providerId || !model.trim()
                  ? "Choisissez un modèle pour le tester"
                  : "Tester ce modèle"
            }
            disabled={!isSuperAdmin || !providerId || !model.trim() || testState === "testing"}
          >
            <Button
              variant="ghost"
              size="icon"
              aria-label="Tester ce modèle"
              onClick={onTest}
              disabled={
                !isSuperAdmin ||
                !providerId ||
                !model.trim() ||
                testState === "testing"
              }
            >
              {testState === "testing" ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Zap className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
          </Hint>
          <Hint
            label={
              dirty
                ? "Annuler les modifications de cette ligne"
                : "Aucune modification sur cette ligne"
            }
            disabled={!dirty}
          >
            <Button
              variant="ghost"
              size="icon"
              aria-label="Annuler les modifications de cette ligne"
              onClick={onCancel}
              disabled={!dirty}
            >
              <Undo2 className="h-4 w-4" aria-hidden="true" />
            </Button>
          </Hint>
        </div>
      </td>
    </tr>
  );
}
