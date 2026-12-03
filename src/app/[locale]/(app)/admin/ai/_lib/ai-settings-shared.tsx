"use client";

import { Lock, Wifi, WifiOff } from "lucide-react";
import { useTranslations } from "next-intl";

// --- Types ---

export interface RolePermissions {
  viewer: { canUseAI: boolean; canUsePlayground: boolean; canViewLogs: boolean };
  editor: { canUseAI: boolean; canUsePlayground: boolean; canViewLogs: boolean };
  admin: { canUseAI: boolean; canUsePlayground: boolean; canViewLogs: boolean };
}

export interface WhisperSettings {
  whisperEnabled: boolean;
  whisperApiUrl: string;
  whisperModel: string;
  whisperLanguage: string;
  whisperDiarize: boolean;
}

export interface TranscriptionSettings {
  engine: "whisper" | "voxtral";
  vocabulary: string;
}

export interface VoxtralSettings {
  voxtralEnabled: boolean;
  voxtralApiUrl: string;
  voxtralModel: string;
  voxtralLanguage: string;
}

export interface OllamaSettings {
  ollamaEnabled: boolean;
  ollamaBaseUrl: string;
  ollamaDefaultModel: string;
}

export interface OllamaModel {
  name: string;
  size?: number;
  details?: { parameter_size?: string; quantization_level?: string };
}


export const OLLAMA_SUGGESTIONS = ["gemma3:4b", "llama3.1:8b", "qwen2.5:7b", "mistral:7b"];

export function formatBytes(bytes?: number): string {
  if (!bytes) return "";
  const gb = bytes / 1024 ** 3;
  if (gb >= 1) return `${gb.toFixed(1)} Go`;
  const mb = bytes / 1024 ** 2;
  return `${mb.toFixed(0)} Mo`;
}


export interface AIAlertsSettings {
  thresholdWarning: number;
  thresholdCritical: number;
  notificationEmail: string;
}

export interface LogRetentionSettings {
  retentionDays: number;
  storeContent: boolean;
}

export interface RerankSettingsForm {
  enabled: boolean;
  chat: boolean;
  help: boolean;
  search: boolean;
}


// --- Toggle component ---

export function Toggle({
  checked,
  onChange,
  disabled,
  label,
  testId,
}: {
  checked: boolean;
  onChange: (val: boolean) => void;
  disabled?: boolean;
  /** Nom accessible : ajoute aussi le rôle `switch` et `aria-checked`. */
  label?: string;
  testId?: string;
}) {
  return (
    <button
      type="button"
      {...(label ? { role: "switch", "aria-checked": checked, "aria-label": label } : {})}
      data-testid={testId}
      onClick={() => !disabled && onChange(!checked)}
      className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
        checked ? "bg-primary" : "bg-gray-300 dark:bg-gray-600"
      } ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
          checked ? "translate-x-6" : "translate-x-1"
        }`}
      />
    </button>
  );
}


// --- Defaults ---

export const DEFAULT_ROLE_PERMISSIONS: RolePermissions = {
  viewer: { canUseAI: false, canUsePlayground: false, canViewLogs: false },
  editor: { canUseAI: true, canUsePlayground: false, canViewLogs: false },
  admin: { canUseAI: true, canUsePlayground: true, canViewLogs: true },
};

export const DEFAULT_TRANSCRIPTION: TranscriptionSettings = {
  engine: "whisper",
  vocabulary: "",
};

export const DEFAULT_WHISPER: WhisperSettings = {
  whisperEnabled: false,
  whisperApiUrl: "http://localhost:9000",
  whisperModel: "Systran/faster-whisper-medium",
  whisperLanguage: "fr",
  whisperDiarize: false,
};

export const DEFAULT_VOXTRAL: VoxtralSettings = {
  voxtralEnabled: false,
  voxtralApiUrl: "http://localhost:9001",
  voxtralModel: "mistralai/Voxtral-Mini-Latest",
  voxtralLanguage: "fr",
};

export const DEFAULT_OLLAMA: OllamaSettings = {
  ollamaEnabled: false,
  ollamaBaseUrl: "http://localhost:11434",
  ollamaDefaultModel: "gemma4:e4b",
};

export const DEFAULT_ALERTS: AIAlertsSettings = {
  thresholdWarning: 80,
  thresholdCritical: 100,
  notificationEmail: "",
};

export const DEFAULT_RETENTION: LogRetentionSettings = {
  retentionDays: 90,
  storeContent: true,
};

// Fermé par défaut (fail-closed) : cohérent avec `normalizeRerankSettings`
// côté serveur, aucune activation accidentelle tant que rien n'est chargé.
export const DEFAULT_RERANK: RerankSettingsForm = {
  enabled: false,
  chat: false,
  help: false,
  search: false,
};

// --- Labels ---

export const ROLE_LABELS: Record<string, string> = {
  viewer: "Lecteur",
  editor: "Éditeur",
  admin: "Administrateur",
};

export const PERMISSION_LABELS: Record<string, string> = {
  canUseAI: "Utiliser l'IA",
  canUsePlayground: "Playground",
  canViewLogs: "Voir les logs",
};

export const WHISPER_MODELS = [
  { value: "Systran/faster-whisper-tiny", label: "Tiny (39M, rapide, qualité limitée)" },
  { value: "Systran/faster-whisper-base", label: "Base (74M, basique)" },
  { value: "Systran/faster-whisper-small", label: "Small (244M, bon compromis)" },
  { value: "Systran/faster-whisper-medium", label: "Medium (769M, recommandé FR)" },
  { value: "Systran/faster-whisper-large-v3", label: "Large v3 (1.5G, meilleure qualité)" },
];
export const TRANSCRIPTION_LANGUAGES = [
  { value: "fr", label: "Français" },
  { value: "en", label: "Anglais" },
  { value: "de", label: "Allemand" },
  { value: "es", label: "Espagnol" },
  { value: "it", label: "Italien" },
];
export const WHISPER_LANGUAGES = TRANSCRIPTION_LANGUAGES;

export const VOXTRAL_MODELS = [
  { value: "mistralai/Voxtral-Mini-4B-Realtime-2602", label: "Voxtral Mini 4B Realtime (GPU >= 16 Go)" },
];


// --- Service health test ---

export interface HealthResult {
  status: "up" | "down";
  latency?: number;
}

export function HealthBadge({ result }: { result?: HealthResult }) {
  if (!result) return null;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      {result.status === "up" ? (
        <>
          <Wifi className="h-3 w-3 text-green-500" />
          <span className="text-green-600">
            En ligne{result.latency ? ` (${result.latency} ms)` : ""}
          </span>
        </>
      ) : (
        <>
          <WifiOff className="h-3 w-3 text-red-500" />
          <span className="text-red-600">Hors ligne</span>
        </>
      )}
    </span>
  );
}


/**
 * Mention affichée à la place des blocs de configuration que l'API réserve à
 * l'administration d'instance (`whisper`, `voxtral`, `ollama`,
 * `transcription`). Les afficher
 * quand même montrerait les valeurs par défaut des constantes ci-dessus, pas
 * celles de l'instance.
 */
export function InstanceOnlySection({ text }: { text: string }) {
  const t = useTranslations("admin.ai.pages");
  return (
    <div className="flex items-start gap-3 rounded-lg border border-border bg-muted/30 px-4 py-3">
      <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
      <div className="space-y-1">
        <p className="text-sm font-medium">
          {t("instanceOnly")}
        </p>
        <p className="text-xs text-muted-foreground">{text}</p>
      </div>
    </div>
  );
}

