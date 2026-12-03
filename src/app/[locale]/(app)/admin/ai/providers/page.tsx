"use client";

import { useState, useEffect } from "react";
import { useTranslations } from "next-intl";
import { Plus, Pencil, Trash2, RefreshCw, Loader2, CheckCircle2, XCircle, Zap, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { HelpTip } from "@/components/ui/help-tip";
import { Hint } from "@/components/ui/hint";
import {
  PROVIDER_PRESETS,
  getPreset,
  buildPresetBaseUrl,
  inferPresetId,
  extractProductId,
} from "@/lib/ai/provider-presets";
import type { DetectedModel } from "@/lib/ai/detect-models";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { useAiProviders, type Provider } from "./_lib/use-ai-providers";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type ConnectorType = "anthropic" | "openai_compatible" | "mistral";

interface ProviderForm {
  id?: string;
  presetId: string;
  productId: string;
  name: string;
  displayName: string;
  connectorType: ConnectorType;
  apiBaseUrl: string;
  apiKey: string;
  defaultModel: string;
  pricing: { input_cost_per_1k: number; output_cost_per_1k: number };
  icon: string;
  color: string;
  locality: "local" | "cloud";
}

const EMPTY_FORM: ProviderForm = {
  presetId: "ollama",
  productId: "",
  name: "",
  displayName: "",
  connectorType: "openai_compatible",
  apiBaseUrl: "http://localhost:11434/v1",
  apiKey: "",
  defaultModel: "",
  pricing: { input_cost_per_1k: 0, output_cost_per_1k: 0 },
  icon: "",
  color: "#6366f1",
  locality: "cloud",
};

const CONNECTOR_LABELS: Record<ConnectorType, string> = {
  anthropic: "Anthropic",
  openai_compatible: "Compatible OpenAI",
  mistral: "Mistral AI",
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Appelle l'API des fournisseurs et rend le verdict visible. Aucun appel de
 * cette page ne doit échouer en silence : l'utilisateur croirait avoir
 * enregistré alors que rien n'a été écrit.
 */
async function callProviderApi(
  method: "POST" | "PATCH" | "DELETE",
  body: unknown,
  failureMessage: string,
): Promise<boolean> {
  let res: Response;
  try {
    res = await fetch("/api/admin/ai/providers", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    toast.error("Le serveur est injoignable, rien n'a été enregistré.");
    return false;
  }

  if (!res.ok) {
    toast.error(
      res.status === 403
        ? "Vous n'avez pas les droits pour modifier les fournisseurs IA."
        : failureMessage,
    );
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function AdminAIProvidersPage() {
  const tp = useTranslations("admin.ai.pages");
  const tpr = useTranslations("admin.ai.pages.providers");
  const { providers, status, reload } = useAiProviders();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Provider | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [form, setForm] = useState<ProviderForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    latency?: number;
    response?: string;
    error?: string;
  } | null>(null);
  const [detectingModels, setDetectingModels] = useState(false);
  const [detectedModels, setDetectedModels] = useState<string[]>([]);
  const [detectedDetails, setDetectedDetails] = useState<
    Record<string, DetectedModel["pricing"]>
  >({});
  const [detectError, setDetectError] = useState<string | null>(null);

  // --- Provider CRUD ---

  function openCreateDialog() {
    setForm(EMPTY_FORM);
    setTestResult(null);
    setDetectedModels([]);
    setDetectError(null);
    setDialogOpen(true);
  }

  function openEditDialog(p: Provider) {
    setForm({
      id: p.id,
      presetId: inferPresetId(p.connectorType, p.apiBaseUrl),
      productId: extractProductId(p.apiBaseUrl),
      name: p.name,
      displayName: p.displayName,
      connectorType: p.connectorType,
      apiBaseUrl: p.apiBaseUrl || "",
      apiKey: "", // Never show the encrypted key
      defaultModel: p.defaultModel || "",
      pricing: {
        input_cost_per_1k: (p.pricing as ProviderForm["pricing"])?.input_cost_per_1k || 0,
        output_cost_per_1k: (p.pricing as ProviderForm["pricing"])?.output_cost_per_1k || 0,
      },
      icon: p.icon || "",
      color: p.color || "#6366f1",
      locality: p.locality === "local" ? "local" : "cloud",
    });
    setTestResult(null);
    setDetectedModels([]);
    setDetectError(null);
    setDialogOpen(true);
  }

  async function saveProvider() {
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        name: form.name,
        displayName: form.displayName,
        connectorType: form.connectorType,
        apiBaseUrl: form.apiBaseUrl || null,
        defaultModel: form.defaultModel || null,
        pricing: form.pricing,
        icon: form.icon || null,
        color: form.color || null,
        locality: form.connectorType === "openai_compatible" ? form.locality : "cloud",
      };

      if (form.apiKey) {
        payload.apiKeyEnc = form.apiKey;
      }

      const isUpdate = !!form.id;
      if (isUpdate) payload.id = form.id;

      const ok = await callProviderApi(
        isUpdate ? "PATCH" : "POST",
        payload,
        isUpdate
          ? "La modification du fournisseur a échoué, rien n'a été enregistré."
          : "La création du fournisseur a échoué, rien n'a été enregistré.",
      );
      if (!ok) return;

      toast.success(
        isUpdate ? "Fournisseur mis à jour." : "Fournisseur ajouté.",
      );
      setDialogOpen(false);
      reload();
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    setDeleting(true);
    const ok = await callProviderApi(
      "DELETE",
      { id: pendingDelete.id },
      "La suppression du fournisseur a échoué, rien n'a été supprimé.",
    );
    setDeleting(false);
    if (!ok) return;
    setPendingDelete(null);
    toast.success("Fournisseur supprimé.");
    reload();
  }

  async function toggleEnabled(p: Provider) {
    const ok = await callProviderApi(
      "PATCH",
      { id: p.id, isEnabled: !p.isEnabled },
      `Impossible de ${p.isEnabled ? "désactiver" : "activer"} « ${p.displayName} », rien n'a été modifié.`,
    );
    if (!ok) return;
    toast.success(
      p.isEnabled
        ? `« ${p.displayName} » désactivé.`
        : `« ${p.displayName} » activé.`,
    );
    reload();
  }

  async function setAsDefault(p: Provider) {
    const ok = await callProviderApi(
      "PATCH",
      { id: p.id, isDefault: true },
      `Impossible de définir « ${p.displayName} » par défaut, rien n'a été modifié.`,
    );
    if (!ok) return;
    toast.success(`« ${p.displayName} » est maintenant le fournisseur par défaut.`);
    reload();
  }

  // --- Test connection ---

  async function testConnection() {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch("/api/admin/ai/providers/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectorType: form.connectorType,
          apiBaseUrl: form.apiBaseUrl,
          apiKey: form.apiKey,
          model: form.defaultModel,
        }),
      });
      const data = await res.json();
      setTestResult(data);
    } catch {
      setTestResult({ success: false, error: "Erreur réseau" });
    } finally {
      setTesting(false);
    }
  }

  // --- Auto-detect models ---

  async function detectModels() {
    setDetectingModels(true);
    setDetectedModels([]);
    setDetectedDetails({});
    setDetectError(null);
    try {
      const res = await fetch("/api/admin/ai/providers/models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apiBaseUrl: form.apiBaseUrl,
          apiKey: form.apiKey,
          connectorType: form.connectorType,
        }),
      });
      const data = await res.json();
      if (res.ok && data.models?.length) {
        setDetectedModels(data.models);
        const details: Record<string, DetectedModel["pricing"]> = {};
        for (const d of (data.details || []) as DetectedModel[]) {
          if (d.pricing) details[d.id] = d.pricing;
        }
        setDetectedDetails(details);
      } else {
        setDetectError(
          data.error ||
            "Aucun modèle détecté. Saisissez le nom du modèle manuellement."
        );
      }
    } catch {
      setDetectError(
        "Connexion impossible. Vérifiez l'URL de base et la clé API."
      );
    } finally {
      setDetectingModels(false);
    }
  }

  // --- Provider presets ---

  function selectPreset(presetId: string) {
    const preset = getPreset(presetId);
    if (!preset) return;
    setDetectedModels([]);
    setDetectError(null);
    setForm((f) => ({
      ...f,
      presetId,
      productId: "",
      connectorType: preset.connectorType,
      apiBaseUrl: buildPresetBaseUrl(preset, ""),
      displayName: f.displayName || preset.defaultDisplayName,
    }));
  }

  function changeProductId(productId: string) {
    setForm((f) => {
      const preset = getPreset(f.presetId);
      return {
        ...f,
        productId,
        apiBaseUrl: preset
          ? buildPresetBaseUrl(preset, productId)
          : f.apiBaseUrl,
      };
    });
  }

  // Auto-détection des modèles : se déclenche quand le fournisseur, l'URL et la
  // clé sont prêts (Ollama sans clé). Débounce pour éviter de spammer pendant la
  // saisie de la clé.
  useEffect(() => {
    if (!dialogOpen) return;
    const preset = getPreset(form.presetId);
    const ready =
      !!form.apiBaseUrl &&
      !form.apiBaseUrl.includes("{product_id}") &&
      (preset ? !preset.needsKey || !!form.apiKey : !!form.apiKey);
    if (!ready) return;
    const t = setTimeout(() => {
      detectModels();
    }, 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    dialogOpen,
    form.presetId,
    form.connectorType,
    form.apiBaseUrl,
    form.apiKey,
  ]);
  // --- Render ---

  if (status === "loading") {
    return (
      <div className="flex items-center justify-center py-20" role="status" aria-live="polite">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label={tp("loading")} />
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold">Fournisseurs IA</h1>
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3"
        >
          <p className="text-sm text-foreground">{tpr("loadError")}</p>
          <Hint label={tp("retryHint")}>
            <Button type="button" variant="outline" onClick={reload} aria-label={tp("retry")}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              {tp("retry")}
            </Button>
          </Hint>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-24">
      <section>
        <div className="flex items-center justify-between mb-4">
          <h1 className="text-2xl font-bold">Fournisseurs IA</h1>
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogTrigger
              render={<Button onClick={openCreateDialog} />}
            >
              <Plus className="h-4 w-4 mr-1" />
              Ajouter un fournisseur
            </DialogTrigger>

            <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>
                  {form.id ? "Modifier le fournisseur" : "Nouveau fournisseur"}
                </DialogTitle>
              </DialogHeader>

              <div className="space-y-4">
                {/* Display name */}
                <div>
                  <label className="text-sm font-medium">
                    Nom d&apos;affichage
                  </label>
                  <input
                    className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
                    value={form.displayName}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        displayName: e.target.value,
                        name: e.target.value
                          .toLowerCase()
                          .replace(/[^a-z0-9]+/g, "-")
                          .replace(/(^-|-$)/g, ""),
                      }))
                    }
                    placeholder="Ollama local"
                  />
                </div>

                {/* Provider preset */}
                <div>
                  <label className="text-sm font-medium">Fournisseur</label>
                  <select
                    className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
                    value={form.presetId}
                    onChange={(e) => selectPreset(e.target.value)}
                  >
                    {PROVIDER_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                  {getPreset(form.presetId)?.help && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {getPreset(form.presetId)?.help}
                    </p>
                  )}
                </div>

                {/* Product ID (Infomaniak) */}
                {getPreset(form.presetId)?.needsProductId && (
                  <div>
                    <label className="text-sm font-medium">
                      Identifiant produit
                    </label>
                    <input
                      className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm font-mono"
                      value={form.productId}
                      onChange={(e) => changeProductId(e.target.value)}
                      placeholder="ex. 1234"
                    />
                  </div>
                )}

                {/* Advanced: connector + base URL (custom only) */}
                {form.presetId === "custom" ? (
                  <>
                    <div>
                      <label className="text-sm font-medium">Connecteur</label>
                      <div className="mt-1 flex gap-4">
                        {(
                          Object.entries(CONNECTOR_LABELS) as [
                            ConnectorType,
                            string
                          ][]
                        ).map(([value, label]) => (
                          <label
                            key={value}
                            className="flex items-center gap-2 text-sm cursor-pointer"
                          >
                            <input
                              type="radio"
                              name="connectorType"
                              value={value}
                              checked={form.connectorType === value}
                              onChange={() =>
                                setForm((f) => ({
                                  ...f,
                                  connectorType: value,
                                }))
                              }
                              className="accent-primary"
                            />
                            {label}
                          </label>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label className="text-sm font-medium">URL de base</label>
                      <input
                        className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm font-mono"
                        value={form.apiBaseUrl}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, apiBaseUrl: e.target.value }))
                        }
                        placeholder="http://localhost:11434/v1"
                      />
                    </div>
                  </>
                ) : (
                  form.apiBaseUrl && (
                    <p className="text-xs text-muted-foreground">
                      URL :{" "}
                      <span className="font-mono">{form.apiBaseUrl}</span>
                    </p>
                  )
                )}

                {/* API Key */}
                {getPreset(form.presetId)?.needsKey !== false && (
                  <div>
                    <label className="text-sm font-medium">Clé API</label>
                    <input
                      type="password"
                      className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
                      value={form.apiKey}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, apiKey: e.target.value }))
                      }
                      placeholder={
                        form.id
                          ? "Laisser vide pour conserver l'actuelle"
                          : getPreset(form.presetId)?.keyPlaceholder || "sk-..."
                      }
                    />
                  </div>
                )}

                {/* Nature du fournisseur (plafond de classification des documents) */}
                <div>
                  <div className="flex items-center gap-1">
                    <label className="text-sm font-medium" htmlFor="provider-locality">
                      Hébergement
                    </label>
                    <HelpTip
                      label={
                        form.connectorType === "openai_compatible"
                          ? "Local : les données restent sur votre infrastructure, les documents confidentiels et secrets peuvent être envoyés. Cloud : tiers, plafond au niveau interne."
                          : "Ce connecteur est toujours hébergé chez un tiers : cloud."
                      }
                    />
                  </div>
                  <select
                    id="provider-locality"
                    aria-label="Hébergement du fournisseur : local ou cloud"
                    className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
                    value={form.connectorType === "openai_compatible" ? form.locality : "cloud"}
                    disabled={form.connectorType !== "openai_compatible"}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        locality: e.target.value === "local" ? "local" : "cloud",
                      }))
                    }
                  >
                    <option value="cloud">Cloud (service d&apos;un tiers)</option>
                    <option value="local">Local (données restent sur l&apos;infrastructure)</option>
                  </select>
                </div>

                {/* Default model */}
                <div>
                  <label className="text-sm font-medium">
                    Modèle par défaut
                  </label>
                  <div className="mt-1 flex gap-2">
                    <input
                      className="flex-1 rounded-md border bg-background px-3 py-2 text-sm"
                      value={form.defaultModel}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          defaultModel: e.target.value,
                        }))
                      }
                      placeholder="gemma4:e4b"
                      list="detected-models"
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={detectModels}
                      disabled={detectingModels || !form.apiBaseUrl}
                      title="Détecter les modèles disponibles"
                    >
                      {detectingModels ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Search className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                  {detectError && (
                    <p className="mt-2 text-xs text-destructive">
                      {detectError}
                    </p>
                  )}
                  {detectedModels.length > 0 && (
                    <datalist id="detected-models">
                      {detectedModels.map((m) => (
                        <option key={m} value={m} />
                      ))}
                    </datalist>
                  )}
                  {detectedModels.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {detectedModels.map((m) => {
                        const p = detectedDetails[m];
                        const per1k = (amount?: number) =>
                          amount != null && p?.unitAmount
                            ? (amount * 1000) / p.unitAmount
                            : undefined;
                        const inK = per1k(p?.input);
                        const outK = per1k(p?.output);
                        const priceLabel =
                          inK != null || outK != null
                            ? `${inK?.toFixed(4) ?? "?"} / ${outK?.toFixed(4) ?? "?"} par 1k`
                            : null;
                        return (
                          <button
                            key={m}
                            type="button"
                            className={cn(
                              "rounded-md border px-2 py-0.5 text-xs transition-colors",
                              form.defaultModel === m
                                ? "border-primary bg-primary/10 text-primary"
                                : "hover:bg-accent"
                            )}
                            title={priceLabel ? `Tarif (HT) : ${priceLabel}` : undefined}
                            onClick={() =>
                              setForm((f) => ({
                                ...f,
                                defaultModel: m,
                                // Pré-remplit les coûts si le fournisseur les expose.
                                pricing:
                                  inK != null || outK != null
                                    ? {
                                        ...f.pricing,
                                        input_cost_per_1k:
                                          inK ?? f.pricing.input_cost_per_1k,
                                        output_cost_per_1k:
                                          outK ?? f.pricing.output_cost_per_1k,
                                      }
                                    : f.pricing,
                              }))
                            }
                          >
                            {m}
                            {priceLabel && (
                              <span className="ml-1 text-[10px] text-muted-foreground">
                                {priceLabel}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Pricing */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-sm font-medium">
                      Coût entrée / 1k tokens
                    </label>
                    <input
                      type="number"
                      step="0.0001"
                      min="0"
                      className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
                      value={form.pricing.input_cost_per_1k}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          pricing: {
                            ...f.pricing,
                            input_cost_per_1k: parseFloat(e.target.value) || 0,
                          },
                        }))
                      }
                    />
                  </div>
                  <div>
                    <label className="text-sm font-medium">
                      Coût sortie / 1k tokens
                    </label>
                    <input
                      type="number"
                      step="0.0001"
                      min="0"
                      className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
                      value={form.pricing.output_cost_per_1k}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          pricing: {
                            ...f.pricing,
                            output_cost_per_1k:
                              parseFloat(e.target.value) || 0,
                          },
                        }))
                      }
                    />
                  </div>
                </div>

                {/* Icon + Color */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-sm font-medium">Icône (emoji)</label>
                    <input
                      className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
                      value={form.icon}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, icon: e.target.value }))
                      }
                      placeholder="🤖"
                    />
                  </div>
                  <div>
                    <label className="text-sm font-medium">Couleur</label>
                    <div className="mt-1 flex items-center gap-2">
                      <input
                        type="color"
                        className="h-9 w-12 rounded-md border cursor-pointer"
                        value={form.color}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, color: e.target.value }))
                        }
                      />
                      <span className="text-sm font-mono text-muted-foreground">
                        {form.color}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Test connection */}
                <div className="rounded-md border p-3 space-y-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={testConnection}
                    disabled={testing || !form.defaultModel}
                  >
                    {testing ? (
                      <Loader2 className="h-4 w-4 animate-spin mr-1" />
                    ) : (
                      <Zap className="h-4 w-4 mr-1" />
                    )}
                    Tester la connexion
                  </Button>
                  {testResult && (
                    <div
                      className={cn(
                        "flex items-center gap-2 text-sm",
                        testResult.success
                          ? "text-green-600"
                          : "text-red-600"
                      )}
                    >
                      {testResult.success ? (
                        <>
                          <CheckCircle2 className="h-4 w-4" />
                          Connexion réussie : {testResult.latency} ms
                          {testResult.response && (
                            <span className="text-muted-foreground">
                              ({testResult.response})
                            </span>
                          )}
                        </>
                      ) : (
                        <>
                          <XCircle className="h-4 w-4" />
                          {testResult.error}
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => setDialogOpen(false)}
                >
                  Annuler
                </Button>
                <Button
                  onClick={saveProvider}
                  disabled={saving || !form.displayName || !form.name}
                >
                  {saving && (
                    <Loader2 className="h-4 w-4 animate-spin mr-1" />
                  )}
                  {form.id ? "Enregistrer" : "Créer"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>

        {/* Providers table */}
        <div className="rounded-lg border overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-4 py-3 text-left font-medium">Nom</th>
                <th className="px-4 py-3 text-left font-medium">Connecteur</th>
                <th className="px-4 py-3 text-left font-medium">Hébergement</th>
                <th className="px-4 py-3 text-left font-medium">URL</th>
                <th className="px-4 py-3 text-left font-medium">
                  Modèle par défaut
                </th>
                <th className="px-4 py-3 text-left font-medium">Statut</th>
                <th className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {providers.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-8 text-center text-muted-foreground"
                  >
                    Aucun fournisseur configuré
                  </td>
                </tr>
              ) : (
                providers.map((p) => (
                  <tr
                    key={p.id}
                    className="border-b last:border-b-0 hover:bg-muted/30 transition-colors"
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        {p.icon && <span>{p.icon}</span>}
                        {p.color && (
                          <span
                            className="inline-block h-3 w-3 rounded-full"
                            style={{ backgroundColor: p.color }}
                          />
                        )}
                        <span className="font-medium">{p.displayName}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {CONNECTOR_LABELS[p.connectorType]}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {p.locality === "local" ? "Local" : "Cloud"}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-muted-foreground max-w-48 truncate">
                      {p.apiBaseUrl || "Non défini"}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">
                      {p.defaultModel || "Non défini"}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => toggleEnabled(p)}
                          className={cn(
                            "rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors",
                            p.isEnabled
                              ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400"
                              : "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400"
                          )}
                        >
                          {p.isEnabled ? "Actif" : "Inactif"}
                        </button>
                        {p.isDefault ? (
                          <span className="rounded-full bg-primary/10 text-primary px-2.5 py-0.5 text-xs font-medium">
                            Par défaut
                          </span>
                        ) : (
                          <button
                            onClick={() => setAsDefault(p)}
                            className="rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground hover:bg-accent transition-colors"
                          >
                            Définir par défaut
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => openEditDialog(p)}
                          title="Modifier"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Hint label="Supprimer">
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            onClick={() => setPendingDelete(p)}
                            aria-label={`Supprimer ${p.displayName}`}
                            className="text-destructive hover:text-destructive"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </Hint>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <Dialog open={pendingDelete !== null} onOpenChange={(o) => !deleting && !o && setPendingDelete(null)}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{tpr("deleteTitle")}</DialogTitle>
            <DialogDescription>
              {tpr("deleteBody", { name: pendingDelete?.displayName ?? "" })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={deleting} onClick={() => setPendingDelete(null)}>
              {tpr("deleteCancel")}
            </Button>
            <Button variant="destructive" disabled={deleting} onClick={confirmDelete}>
              {deleting ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Trash2 aria-hidden="true" />
              )}
              {tpr("deleteConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );
}
