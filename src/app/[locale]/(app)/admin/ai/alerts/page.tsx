"use client";

import { Bell, Database } from "lucide-react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Hint } from "@/components/ui/hint";
import { AiSettingsFrame } from "../_lib/ai-settings-frame";
import {
  DEFAULT_ALERTS,
  DEFAULT_RETENTION,
  Toggle,
  type AIAlertsSettings,
  type LogRetentionSettings,
} from "../_lib/ai-settings-shared";
import { useAiSettingsSlice } from "../_lib/use-ai-settings-slice";

interface AlertsSlice {
  alerts: AIAlertsSettings;
  retention: LogRetentionSettings;
}

function selectAlerts(raw: Record<string, unknown>): AlertsSlice {
  const stored = (raw.ai_alerts ?? {}) as Partial<AIAlertsSettings> & { retention?: Partial<LogRetentionSettings> };
  const { retention, ...alerts } = stored;
  return {
    alerts: { ...DEFAULT_ALERTS, ...alerts },
    retention: { ...DEFAULT_RETENTION, ...(retention ?? {}) },
  };
}

export default function AdminAiAlertsPage() {
  const tp = useTranslations("admin.ai.pages.alerts");

  // Seule clé écrite : ai_alerts, avec la rétention imbriquée comme avant.
  const slice = useAiSettingsSlice<AlertsSlice>({
    select: selectAlerts,
    toPayload: (v) => ({ ai_alerts: { ...v.alerts, retention: v.retention } }),
  });
  const v = slice.value;

  return (
    <AiSettingsFrame
      title={tp("title")}
      icon={Bell}
      status={slice.status}
      onRetry={slice.reload}
      isDirty={slice.isDirty}
      saving={slice.saving}
      onSave={slice.save}
      onDiscard={slice.discard}
    >
      {v && (
        <div className="space-y-6 pb-24">
          <div className="rounded-lg border bg-card p-6 space-y-6" data-testid="alerts-card">
            <div className="flex items-center gap-2">
              <Bell className="h-5 w-5 text-amber-500" aria-hidden="true" />
              <h3 className="text-lg font-semibold">Coûts et alertes</h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label htmlFor="threshold-warning">Seuil d&apos;avertissement (%)</Label>
                <Input
                  id="threshold-warning"
                  type="number"
                  min={0}
                  max={100}
                  value={v.alerts.thresholdWarning}
                  onChange={(e) =>
                    slice.setValue((p) => ({
                      ...p,
                      alerts: { ...p.alerts, thresholdWarning: parseInt(e.target.value) || 0 },
                    }))
                  }
                />
                <p className="text-xs text-muted-foreground">Notification quand le budget atteint ce pourcentage</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="threshold-critical">Seuil critique (%)</Label>
                <Input
                  id="threshold-critical"
                  type="number"
                  min={0}
                  max={200}
                  value={v.alerts.thresholdCritical}
                  onChange={(e) =>
                    slice.setValue((p) => ({
                      ...p,
                      alerts: { ...p.alerts, thresholdCritical: parseInt(e.target.value) || 0 },
                    }))
                  }
                />
                <p className="text-xs text-muted-foreground">Alerte critique quand le budget est dépassé</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="notification-email">Email de notification</Label>
                <Input
                  id="notification-email"
                  type="email"
                  value={v.alerts.notificationEmail}
                  onChange={(e) =>
                    slice.setValue((p) => ({ ...p, alerts: { ...p.alerts, notificationEmail: e.target.value } }))
                  }
                  placeholder="admin@example.com"
                />
                <p className="text-xs text-muted-foreground">Adresse qui recevra les alertes de dépassement</p>
              </div>
            </div>
          </div>

          <div className="rounded-lg border bg-card p-6 space-y-6" data-testid="retention-card">
            <div className="flex items-center gap-2">
              <Database className="h-5 w-5 text-green-500" aria-hidden="true" />
              <h3 className="text-lg font-semibold">Rétention des logs</h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label htmlFor="retention-days">Durée de rétention (jours)</Label>
                <Input
                  id="retention-days"
                  type="number"
                  min={1}
                  max={365}
                  value={v.retention.retentionDays}
                  onChange={(e) =>
                    slice.setValue((p) => ({
                      ...p,
                      retention: { ...p.retention, retentionDays: parseInt(e.target.value) || 90 },
                    }))
                  }
                />
                <p className="text-xs text-muted-foreground">Les logs plus anciens seront automatiquement supprimés</p>
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium">Stocker le contenu des requêtes</p>
                  <p className="text-xs text-muted-foreground">
                    Conserve le prompt et la réponse dans les logs (utile pour le débogage)
                  </p>
                </div>
                <Hint label="Stocker le contenu des requêtes" align="end">
                  <Toggle
                    checked={v.retention.storeContent}
                    onChange={(val) => slice.setValue((p) => ({ ...p, retention: { ...p.retention, storeContent: val } }))}
                    label="Stocker le contenu des requêtes"
                    testId="retention-store-content"
                  />
                </Hint>
              </div>
            </div>
          </div>
        </div>
      )}
    </AiSettingsFrame>
  );
}
