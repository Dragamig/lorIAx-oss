"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ArrowRight, Bot, Power } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Link } from "@/i18n/routing";
import { Hint } from "@/components/ui/hint";
import { DEFAULT_CHAT_ACTIONS, type ChatActionsSettings } from "@/lib/ai/chat-actions-settings-shared";
import { isValidRetentionInput } from "@/lib/ai/cinder/history/retention-settings-shared";
import { AiSettingsFrame } from "../_lib/ai-settings-frame";
import { Toggle } from "../_lib/ai-settings-shared";
import { useAiSettingsSlice } from "../_lib/use-ai-settings-slice";
import { ChatActionsSection } from "./chat-actions-section";
import { CinderHistorySection } from "./cinder-history-section";

async function putChatActions(value: ChatActionsSettings, errorMessage: string): Promise<void> {
  const res = await fetch("/api/admin/ai/chat-actions", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || errorMessage);
  }
}

async function putHistoryRetention(days: number, errorMessage: string): Promise<void> {
  const res = await fetch("/api/admin/ai/history-retention", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ retentionDays: days }),
  });
  if (!res.ok) throw new Error(errorMessage);
}

export default function AdminAiCinderPage() {
  const t = useTranslations("admin.ai.pages");
  const tc = useTranslations("admin.ai.pages.cinder");
  const tHistory = useTranslations("admin.ai.cinderHistory");

  // Interrupteur : seule clé écrite par PUT /api/admin/ai/settings. Absente ou
  // non booléenne = allumé (même règle que isHelpAssistantEnabled).
  const slice = useAiSettingsSlice<{ enabled: boolean }>({
    select: (raw) => ({ enabled: raw.help_assistant_enabled !== false }),
    toPayload: (v) => ({ help_assistant_enabled: v.enabled }),
  });

  const [aiConfigured, setAiConfigured] = useState(true);
  useEffect(() => {
    fetch("/api/help/enabled")
      .then((r) => r.json() as Promise<{ aiConfigured?: boolean }>)
      .then((d) => setAiConfigured(d.aiConfigured !== false))
      .catch(() => {});
  }, []);

  // Actions sur les bases : réglage de l'organisation. `null` = non lu.
  const [chatActions, setChatActions] = useState<ChatActionsSettings | null>(null);
  const [chatSaved, setChatSaved] = useState<ChatActionsSettings | null>(null);
  const [chatError, setChatError] = useState(false);
  const loadChatActions = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/ai/chat-actions");
      if (!res.ok) throw new Error(String(res.status));
      const loaded = { ...DEFAULT_CHAT_ACTIONS, ...((await res.json()) as Partial<ChatActionsSettings>) };
      setChatActions(loaded);
      setChatSaved(loaded);
      setChatError(false);
    } catch {
      setChatActions(null);
      setChatSaved(null);
      setChatError(true);
    }
  }, []);

  // Délai de purge de l'historique. `null` = non lu.
  const [historyDays, setHistoryDays] = useState<string | null>(null);
  const [historySaved, setHistorySaved] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState(false);
  const [historyRetrying, setHistoryRetrying] = useState(false);
  const loadHistory = useCallback(async () => {
    setHistoryRetrying(true);
    try {
      const res = await fetch("/api/admin/ai/history-retention");
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { retentionDays?: unknown };
      if (typeof data.retentionDays !== "number") throw new Error("invalid");
      const loaded = String(data.retentionDays);
      setHistoryDays(loaded);
      setHistorySaved(loaded);
      setHistoryError(false);
    } catch {
      setHistoryDays(null);
      setHistorySaved(null);
      setHistoryError(true);
    } finally {
      setHistoryRetrying(false);
    }
  }, []);

  useEffect(() => {
    void loadChatActions();
    void loadHistory();
  }, [loadChatActions, loadHistory]);

  const [saving, setSaving] = useState(false);

  const chatChanged =
    chatActions !== null && chatSaved !== null && JSON.stringify(chatActions) !== JSON.stringify(chatSaved);
  const historyInvalid = historyDays !== null && !isValidRetentionInput(historyDays);
  const historyChanged =
    historyDays !== null && historySaved !== null && historyDays !== historySaved && !historyInvalid;
  const isDirty = slice.isDirty || chatChanged || (historyDays !== null && historyDays !== historySaved);

  const handleSave = async (): Promise<boolean> => {
    if (historyInvalid) return false;
    setSaving(true);
    try {
      const prevEnabled = slice.saved;
      const enabledChanged = slice.isDirty;
      const prevChat = chatSaved;
      const prevHistory = historySaved;
      // Une seule annonce de succès pour l'enregistrement combiné : le hook reste silencieux
      // dès qu'une autre section est aussi enregistrée.
      const combined = enabledChanged && (chatChanged || historyChanged);
      if (enabledChanged) {
        const ok = await slice.save({ silent: combined });
        if (!ok) return false;
      }
      if (!chatChanged && !historyChanged) return true;

      try {
        // Chaque section devient sa propre référence dès que SON écriture réussit,
        // même si la suivante échoue.
        if (chatChanged && chatActions) {
          await putChatActions(chatActions, t("saveError"));
          setChatSaved(chatActions);
        }
        if (historyChanged && historyDays !== null) {
          await putHistoryRetention(Number(historyDays), tHistory("saveError"));
          setHistorySaved(historyDays);
        }
      } catch (e) {
        toast.error(e instanceof Error ? e.message : t("saveError"));
        return false;
      }

      const restoreEnabled = async () => {
        if (!prevEnabled) return;
        await slice.revert(prevEnabled);
      };
      const restoreChat = async () => {
        if (!prevChat) return;
        await putChatActions(prevChat, tHistory("undoError"));
        setChatActions(prevChat);
        setChatSaved(prevChat);
      };
      const restoreHistory = async () => {
        if (prevHistory === null) return;
        await putHistoryRetention(Number(prevHistory), tHistory("undoError"));
        setHistoryDays(prevHistory);
        setHistorySaved(prevHistory);
      };

      if (historyChanged && !chatChanged && !enabledChanged) {
        toast.success(tHistory("saved", { days: historyDays ?? "" }), {
          action: {
            label: tHistory("undo"),
            onClick: async () => {
              try {
                await restoreHistory();
                toast.success(tHistory("undone", { days: prevHistory ?? "" }));
              } catch (e) {
                toast.error(e instanceof Error ? e.message : tHistory("undoError"));
              }
            },
          },
        });
      } else {
        toast.success(t("saved"), {
          action: {
            label: t("savedUndo"),
            onClick: async () => {
              try {
                if (enabledChanged) await restoreEnabled();
                if (historyChanged) await restoreHistory();
                if (chatChanged) await restoreChat();
                toast.success(historyChanged ? tHistory("undoneAll") : t("undone"));
              } catch (e) {
                toast.error(e instanceof Error ? e.message : tHistory("undoError"));
              }
            },
          },
        });
      }
      return true;
    } finally {
      setSaving(false);
    }
  };

  const handleDiscard = () => {
    slice.discard();
    setChatActions(chatSaved);
    setHistoryDays(historySaved);
  };

  const cardClass = "rounded-lg border bg-card p-6 space-y-6";
  const enabled = slice.value?.enabled ?? true;

  return (
    <AiSettingsFrame
      title={tc("title")}
      icon={Bot}
      status={slice.status}
      onRetry={slice.reload}
      isDirty={isDirty}
      saving={saving || slice.saving}
      onSave={handleSave}
      onDiscard={handleDiscard}
      blockedHint={historyInvalid ? tHistory("blockedHint") : undefined}
    >
      <div className="space-y-6 pb-24">
        <div className={cardClass} data-testid="cinder-activation">
          <div className="flex items-center gap-2">
            <Power className="h-5 w-5 text-cyan-500" aria-hidden="true" />
            <h3 className="text-lg font-semibold">{tc("activation")}</h3>
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium">{tc("enable")}</p>
              <p className="text-xs text-muted-foreground">{tc("enableHint")}</p>
            </div>
            <Hint label={tc("enable")} align="end">
              <Toggle
                checked={enabled}
                onChange={(v) => slice.setValue({ enabled: v })}
                label={tc("enable")}
                testId="cinder-enable"
              />
            </Hint>
          </div>
          {enabled && !aiConfigured && (
            <div className="flex items-start gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-4">
              <AlertTriangle className="h-5 w-5 flex-shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <div className="space-y-2">
                <p className="text-sm font-medium">{tc("noAi")}</p>
                <p className="text-xs text-muted-foreground">{tc("noAiHint")}</p>
                <Link
                  href="/admin/ai/providers"
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  {tc("noAiLink")}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>
          )}
        </div>

        {chatActions ? (
          <ChatActionsSection status="ready" value={chatActions} onChange={setChatActions} />
        ) : chatError ? (
          <ChatActionsSection status="error" message={t("loadError")} onRetry={loadChatActions} />
        ) : null}

        {historyDays !== null ? (
          <CinderHistorySection status="ready" days={historyDays} onChange={setHistoryDays} />
        ) : historyError ? (
          <CinderHistorySection
            status="error"
            message={tHistory("loadError")}
            onRetry={loadHistory}
            retrying={historyRetrying}
          />
        ) : (
          <CinderHistorySection status="loading" />
        )}
      </div>
    </AiSettingsFrame>
  );
}
