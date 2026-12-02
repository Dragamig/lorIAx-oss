"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Download, Loader2, RefreshCw, Server, Wifi } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ModuleActivationNotice } from "@/components/admin/module-activation-notice";
import { AiSettingsFrame } from "../_lib/ai-settings-frame";
import {
  DEFAULT_OLLAMA,
  DEFAULT_TRANSCRIPTION,
  DEFAULT_VOXTRAL,
  DEFAULT_WHISPER,
  HealthBadge,
  InstanceOnlySection,
  OLLAMA_SUGGESTIONS,
  TRANSCRIPTION_LANGUAGES,
  Toggle,
  VOXTRAL_MODELS,
  WHISPER_LANGUAGES,
  WHISPER_MODELS,
  formatBytes,
  type HealthResult,
  type OllamaModel,
  type OllamaSettings,
  type TranscriptionSettings,
  type VoxtralSettings,
  type WhisperSettings,
} from "../_lib/ai-settings-shared";
import { useAiSettingsSlice } from "../_lib/use-ai-settings-slice";

interface SelfHostedSlice {
  transcription: TranscriptionSettings;
  whisper: WhisperSettings;
  voxtral: VoxtralSettings;
  ollama: OllamaSettings;
}

function selectSelfHosted(raw: Record<string, unknown>): SelfHostedSlice {
  return {
    transcription: { ...DEFAULT_TRANSCRIPTION, ...((raw.transcription ?? {}) as Partial<TranscriptionSettings>) },
    whisper: { ...DEFAULT_WHISPER, ...((raw.whisper ?? {}) as Partial<WhisperSettings>) },
    voxtral: { ...DEFAULT_VOXTRAL, ...((raw.voxtral ?? {}) as Partial<VoxtralSettings>) },
    ollama: { ...DEFAULT_OLLAMA, ...((raw.ollama ?? {}) as Partial<OllamaSettings>) },
  };
}

const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

export default function AdminAiSelfHostedPage() {
  const tp = useTranslations("admin.ai.pages.selfHosted");

  const slice = useAiSettingsSlice<SelfHostedSlice>({
    select: selectSelfHosted,
    // Infrastructure d'instance : jamais émise par un administrateur d'organisation.
    // `whisperEnabled` est l'interrupteur du module Transcription (écrit depuis /admin/modules).
    toPayload: (v, { isInstanceAdmin }) => {
      if (!isInstanceAdmin) return {};
      const { whisperEnabled: _omit, ...whisperConfig } = v.whisper;
      void _omit;
      return { transcription: v.transcription, whisper: whisperConfig, voxtral: v.voxtral, ollama: v.ollama };
    },
  });
  const { isInstanceAdmin, status } = slice;
  const v = slice.value;

  const [healthResults, setHealthResults] = useState<Record<string, HealthResult>>({});
  const [testingHealth, setTestingHealth] = useState<Record<string, boolean>>({});
  const [ollamaModels, setOllamaModels] = useState<OllamaModel[] | null>(null);
  const [ollamaModelsLoading, setOllamaModelsLoading] = useState(false);
  const [ollamaModelsError, setOllamaModelsError] = useState<string | null>(null);
  const [ollamaPullName, setOllamaPullName] = useState("");
  const [ollamaPulling, setOllamaPulling] = useState(false);

  const down = (service: string) => setHealthResults((p) => ({ ...p, [service]: { status: "down" } }));

  const testConnection = async (service: "whisper" | "ollama" | "voxtral") => {
    setTestingHealth((p) => ({ ...p, [service]: true }));
    try {
      if (service === "voxtral") {
        const start = Date.now();
        const res = await fetch(`${v?.voxtral.voxtralApiUrl}/health`);
        if (res.ok) setHealthResults((p) => ({ ...p, voxtral: { status: "up", latency: Date.now() - start } }));
        else down("voxtral");
      } else {
        const res = await fetch("/api/admin/services/health");
        if (res.ok) {
          const data = await res.json();
          if (data[service]) setHealthResults((p) => ({ ...p, [service]: data[service] }));
          else down(service);
        } else down(service);
      }
    } catch {
      down(service);
    } finally {
      setTestingHealth((p) => ({ ...p, [service]: false }));
    }
  };

  const loadOllamaModels = useCallback(async () => {
    setOllamaModelsLoading(true);
    setOllamaModelsError(null);
    try {
      const res = await fetch("/api/admin/services/ollama-models");
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setOllamaModelsError(data.error || "Impossible de joindre Ollama");
        setOllamaModels(null);
        return;
      }
      const data = await res.json();
      setOllamaModels(Array.isArray(data.models) ? data.models : []);
    } catch {
      setOllamaModelsError("Impossible de joindre Ollama");
      setOllamaModels(null);
    } finally {
      setOllamaModelsLoading(false);
    }
  }, []);

  const ollamaEnabled = v?.ollama.ollamaEnabled ?? false;
  const [ollamaTried, setOllamaTried] = useState(false);
  useEffect(() => {
    if (isInstanceAdmin && status === "ready" && ollamaEnabled && !ollamaTried) {
      setOllamaTried(true);
      void loadOllamaModels();
    }
  }, [isInstanceAdmin, status, ollamaEnabled, ollamaTried, loadOllamaModels]);

  const pullOllamaModel = async (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setOllamaPulling(true);
    try {
      const res = await fetch("/api/admin/services/ollama-models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      if (res.ok) {
        toast.success(`Modèle ${trimmed} téléchargé`);
        setOllamaPullName("");
        await loadOllamaModels();
      } else {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error || "Échec du téléchargement");
      }
    } catch {
      toast.error("Échec du téléchargement");
    } finally {
      setOllamaPulling(false);
    }
  };

  const testButton = (service: "whisper" | "ollama" | "voxtral", name: string) => (
    <Hint label={`Tester la connexion à ${name}`}>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => void testConnection(service)}
        disabled={testingHealth[service]}
        aria-label={`Tester la connexion ${name}`}
      >
        {testingHealth[service] ? (
          <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" />
        ) : (
          <Wifi className="h-4 w-4 mr-2" aria-hidden="true" />
        )}
        Tester la connexion
      </Button>
    </Hint>
  );

  const activeBadge = (
    <span className="text-[10px] font-semibold uppercase tracking-wider bg-primary/10 text-primary px-1.5 py-0.5 rounded">
      Actif
    </span>
  );

  return (
    <AiSettingsFrame
      title={tp("title")}
      icon={Server}
      status={status}
      onRetry={slice.reload}
      isDirty={slice.isDirty}
      saving={slice.saving}
      onSave={slice.save}
      onDiscard={slice.discard}
    >
      {v && (
        <div className="space-y-8 pb-24">
          <p className="text-xs text-muted-foreground">
            Moteurs de transcription et LLM exécutés sur votre infrastructure. Les fournisseurs externes (OpenAI,
            Anthropic, Mistral cloud…) se configurent dans Fournisseurs.
          </p>

          {!isInstanceAdmin && (
            <InstanceOnlySection text="Les services auto-hébergés (Faster-Whisper, Voxtral, Ollama) sont partagés par toute l'instance, tout comme le moteur de transcription retenu et le vocabulaire métier, qui valent pour l'ensemble des organisations. Leur adresse, leurs modèles, leurs tests de connexion et ce choix de moteur ne sont ni lisibles ni modifiables depuis l'administration d'une organisation." />
          )}

          {isInstanceAdmin && (
            <div className="rounded-lg border bg-card p-6 space-y-6" data-testid="transcription-card">
              <div className="flex items-center gap-3">
                <h3 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
                  Transcription audio
                </h3>
                <div className="h-px flex-1 bg-border" />
              </div>

              <div className="space-y-4">
                <div>
                  <p className="text-sm font-medium">Moteur de transcription</p>
                  <p className="text-xs text-muted-foreground">
                    Choisissez le service utilisé pour la transcription audio vers texte
                  </p>
                </div>
                <div className="flex gap-2">
                  {(
                    [
                      ["whisper", "Faster-Whisper (CPU)"],
                      ["voxtral", "Voxtral Realtime (GPU)"],
                    ] as const
                  ).map(([engine, label]) => (
                    <button
                      key={engine}
                      type="button"
                      aria-pressed={v.transcription.engine === engine}
                      onClick={() => slice.setValue((p) => ({ ...p, transcription: { ...p.transcription, engine } }))}
                      className={`flex-1 rounded-lg border px-4 py-3 text-sm font-medium transition-colors ${
                        v.transcription.engine === engine
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border bg-transparent text-muted-foreground hover:bg-muted/50"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="transcription-vocabulary">Vocabulaire métier</Label>
                  <textarea
                    id="transcription-vocabulary"
                    value={v.transcription.vocabulary}
                    onChange={(e) =>
                      slice.setValue((p) => ({ ...p, transcription: { ...p.transcription, vocabulary: e.target.value } }))
                    }
                    placeholder="LorIAx, Hocuspocus, MasterProject, Ollama"
                    rows={3}
                    className="flex w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  />
                  <p className="text-xs text-muted-foreground">
                    Noms propres, acronymes et termes spécifiques à votre organisation. Séparez-les par des virgules.
                    Améliore la reconnaissance des mots peu courants. Partagé entre tous les moteurs de transcription.
                  </p>
                </div>
              </div>

              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium">Faster-Whisper (transcription CPU)</p>
                    {v.transcription.engine === "whisper" && activeBadge}
                  </div>
                  <HealthBadge result={healthResults.whisper} />
                </div>
                <ModuleActivationNotice enabled={v.whisper.whisperEnabled} moduleName="Transcription" />
                <div className="space-y-4 p-4 rounded-lg border border-border bg-muted/30">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="whisper-url">URL du service</Label>
                      <Input
                        id="whisper-url"
                        value={v.whisper.whisperApiUrl}
                        onChange={(e) =>
                          slice.setValue((p) => ({ ...p, whisper: { ...p.whisper, whisperApiUrl: e.target.value } }))
                        }
                        placeholder="http://localhost:9000"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="whisper-model">Modèle</Label>
                      <select
                        id="whisper-model"
                        value={v.whisper.whisperModel}
                        onChange={(e) =>
                          slice.setValue((p) => ({ ...p, whisper: { ...p.whisper, whisperModel: e.target.value } }))
                        }
                        className={SELECT_CLASS}
                      >
                        {WHISPER_MODELS.map((m) => (
                          <option key={m.value} value={m.value}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="whisper-lang">Langue</Label>
                      <select
                        id="whisper-lang"
                        value={v.whisper.whisperLanguage}
                        onChange={(e) =>
                          slice.setValue((p) => ({ ...p, whisper: { ...p.whisper, whisperLanguage: e.target.value } }))
                        }
                        className={SELECT_CLASS}
                      >
                        {WHISPER_LANGUAGES.map((l) => (
                          <option key={l.value} value={l.value}>
                            {l.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex items-center justify-between pt-6">
                      <Label htmlFor="whisper-diarize">Diarisation (identification des locuteurs)</Label>
                      <Hint label="Diarisation (identification des locuteurs)" align="end">
                        <Toggle
                          checked={v.whisper.whisperDiarize}
                          onChange={(val) => slice.setValue((p) => ({ ...p, whisper: { ...p.whisper, whisperDiarize: val } }))}
                          label="Diarisation (identification des locuteurs)"
                          testId="whisper-diarize"
                        />
                      </Hint>
                    </div>
                  </div>
                  {testButton("whisper", "Faster-Whisper")}
                </div>
              </div>

              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium">Voxtral Realtime (transcription GPU)</p>
                    {v.transcription.engine === "voxtral" && activeBadge}
                  </div>
                  <div className="flex items-center gap-3">
                    <HealthBadge result={healthResults.voxtral} />
                    <Hint label="Activer Voxtral" align="end">
                      <Toggle
                        checked={v.voxtral.voxtralEnabled}
                        onChange={(val) => slice.setValue((p) => ({ ...p, voxtral: { ...p.voxtral, voxtralEnabled: val } }))}
                        label="Activer Voxtral"
                        testId="voxtral-enabled"
                      />
                    </Hint>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  Mistral Voxtral Mini 4B Realtime : transcription temps réel via vLLM. Requiert un GPU NVIDIA avec au
                  moins 16 Go de VRAM.
                </p>
                {v.voxtral.voxtralEnabled && (
                  <div className="space-y-4 p-4 rounded-lg border border-border bg-muted/30">
                    {healthResults.voxtral?.status !== "up" && (
                      <div className="rounded-md bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-3 py-2">
                        <p className="text-xs text-amber-800 dark:text-amber-200">
                          Service Voxtral non joignable. Vérifiez que le profil Docker
                          <code className="bg-amber-100 dark:bg-amber-900 px-1 rounded mx-1">voxtral</code>
                          est lancé et qu&apos;un GPU est disponible. En attendant, Whisper prend le relais
                          automatiquement.
                        </p>
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="voxtral-url">URL du service</Label>
                        <Input
                          id="voxtral-url"
                          value={v.voxtral.voxtralApiUrl}
                          onChange={(e) =>
                            slice.setValue((p) => ({ ...p, voxtral: { ...p.voxtral, voxtralApiUrl: e.target.value } }))
                          }
                          placeholder="http://localhost:9001"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="voxtral-model">Modèle</Label>
                        <select
                          id="voxtral-model"
                          value={v.voxtral.voxtralModel}
                          onChange={(e) =>
                            slice.setValue((p) => ({ ...p, voxtral: { ...p.voxtral, voxtralModel: e.target.value } }))
                          }
                          className={SELECT_CLASS}
                        >
                          {VOXTRAL_MODELS.map((m) => (
                            <option key={m.value} value={m.value}>
                              {m.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="voxtral-lang">Langue</Label>
                        <select
                          id="voxtral-lang"
                          value={v.voxtral.voxtralLanguage}
                          onChange={(e) =>
                            slice.setValue((p) => ({ ...p, voxtral: { ...p.voxtral, voxtralLanguage: e.target.value } }))
                          }
                          className={SELECT_CLASS}
                        >
                          {TRANSCRIPTION_LANGUAGES.map((l) => (
                            <option key={l.value} value={l.value}>
                              {l.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    {testButton("voxtral", "Voxtral")}
                    <p className="text-xs text-muted-foreground italic">
                      Pour activer : lancer le profil Docker
                      <code className="bg-muted px-1 rounded mx-1">--profile voxtral</code>
                      sur un serveur avec GPU NVIDIA. Le modèle (4B params, BF16, ~8 Go) se télécharge au premier
                      démarrage.
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {isInstanceAdmin && (
            <div className="rounded-lg border bg-card p-6 space-y-6" data-testid="ollama-card">
              <div className="flex items-center gap-3">
                <h3 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">LLM local</h3>
                <div className="h-px flex-1 bg-border" />
              </div>
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium">Ollama (LLM local)</p>
                    <p className="text-xs text-muted-foreground">
                      Modèles de langage locaux pour les résumés et le chat IA
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <HealthBadge result={healthResults.ollama} />
                    <Hint label="Activer Ollama" align="end">
                      <Toggle
                        checked={v.ollama.ollamaEnabled}
                        onChange={(val) => slice.setValue((p) => ({ ...p, ollama: { ...p.ollama, ollamaEnabled: val } }))}
                        label="Activer Ollama"
                        testId="ollama-enabled"
                      />
                    </Hint>
                  </div>
                </div>

                {v.ollama.ollamaEnabled && (
                  <div className="space-y-4 p-4 rounded-lg border border-border bg-muted/30">
                    <div className="space-y-2">
                      <Label htmlFor="ollama-url">URL du service</Label>
                      <Input
                        id="ollama-url"
                        value={v.ollama.ollamaBaseUrl}
                        onChange={(e) =>
                          slice.setValue((p) => ({ ...p, ollama: { ...p.ollama, ollamaBaseUrl: e.target.value } }))
                        }
                        placeholder="http://localhost:11434"
                      />
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <Label>Modèles installés</Label>
                        <Hint label="Actualiser la liste des modèles" align="end">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => void loadOllamaModels()}
                            disabled={ollamaModelsLoading}
                            className="h-7 px-2"
                            aria-label="Actualiser la liste des modèles"
                          >
                            <RefreshCw
                              className={`h-3.5 w-3.5 ${ollamaModelsLoading ? "animate-spin" : ""}`}
                              aria-hidden="true"
                            />
                          </Button>
                        </Hint>
                      </div>

                      {ollamaModelsError && (
                        <div className="rounded-md border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-3 py-2">
                          <p className="text-xs text-amber-800 dark:text-amber-200">
                            {ollamaModelsError}. Vérifiez que le service est démarré à l&apos;URL ci-dessus.
                          </p>
                        </div>
                      )}
                      {!ollamaModelsError && ollamaModels && ollamaModels.length === 0 && (
                        <p className="text-xs text-muted-foreground italic">
                          Aucun modèle installé. Téléchargez-en un ci-dessous.
                        </p>
                      )}
                      {!ollamaModelsError && ollamaModels && ollamaModels.length > 0 && (
                        <div className="rounded-md border border-border bg-card divide-y divide-border">
                          {ollamaModels.map((m) => {
                            const isDefault = v.ollama.ollamaDefaultModel === m.name;
                            return (
                              <button
                                type="button"
                                key={m.name}
                                aria-pressed={isDefault}
                                aria-label={`Modèle par défaut : ${m.name}`}
                                onClick={() =>
                                  slice.setValue((p) => ({ ...p, ollama: { ...p.ollama, ollamaDefaultModel: m.name } }))
                                }
                                className={`flex w-full items-center justify-between px-3 py-2 text-left text-sm transition-colors hover:bg-muted/50 ${
                                  isDefault ? "bg-primary/5" : ""
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                                      isDefault ? "border-primary bg-primary text-primary-foreground" : "border-border"
                                    }`}
                                  >
                                    {isDefault && <Check className="h-3 w-3" aria-hidden="true" />}
                                  </span>
                                  <span className="font-medium truncate">{m.name}</span>
                                  {m.details?.parameter_size && (
                                    <span className="text-xs text-muted-foreground shrink-0">
                                      {m.details.parameter_size}
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="text-xs text-muted-foreground">{formatBytes(m.size)}</span>
                                  {isDefault && (
                                    <span className="text-[10px] font-semibold uppercase tracking-wider bg-primary/10 text-primary px-1.5 py-0.5 rounded">
                                      Défaut
                                    </span>
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                      {ollamaModelsError && (
                        <div className="space-y-1">
                          <Label htmlFor="ollama-model-fallback" className="text-xs">
                            Modèle par défaut (saisie manuelle)
                          </Label>
                          <Input
                            id="ollama-model-fallback"
                            value={v.ollama.ollamaDefaultModel}
                            onChange={(e) =>
                              slice.setValue((p) => ({ ...p, ollama: { ...p.ollama, ollamaDefaultModel: e.target.value } }))
                            }
                            placeholder="gemma3:4b"
                          />
                        </div>
                      )}
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="ollama-pull">Ajouter un modèle</Label>
                      <div className="flex gap-2">
                        <Input
                          id="ollama-pull"
                          value={ollamaPullName}
                          onChange={(e) => setOllamaPullName(e.target.value)}
                          placeholder="ex. gemma3:4b"
                          disabled={ollamaPulling}
                        />
                        <Hint
                          label={
                            !ollamaPullName.trim() ? "Saisissez un nom de modèle pour le télécharger" : "Télécharger le modèle"
                          }
                          disabled={ollamaPulling || !ollamaPullName.trim()}
                          align="end"
                        >
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => void pullOllamaModel(ollamaPullName)}
                            disabled={ollamaPulling || !ollamaPullName.trim()}
                            aria-label="Télécharger le modèle"
                          >
                            {ollamaPulling ? (
                              <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" />
                            ) : (
                              <Download className="h-4 w-4 mr-2" aria-hidden="true" />
                            )}
                            Télécharger
                          </Button>
                        </Hint>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs text-muted-foreground">Suggestions :</span>
                        {OLLAMA_SUGGESTIONS.map((s) => (
                          <button
                            type="button"
                            key={s}
                            onClick={() => setOllamaPullName(s)}
                            disabled={ollamaPulling}
                            aria-label={`Suggestion : ${s}`}
                            className="text-xs rounded-md border border-border bg-transparent px-2 py-1 min-h-6 hover:bg-muted/50 disabled:opacity-50"
                          >
                            {s}
                          </button>
                        ))}
                      </div>
                      {ollamaPulling && (
                        <p className="text-xs text-muted-foreground italic">
                          Téléchargement en cours… cela peut prendre plusieurs minutes selon la taille du modèle.
                        </p>
                      )}
                    </div>

                    {testButton("ollama", "Ollama")}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </AiSettingsFrame>
  );
}
