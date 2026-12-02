"use client";

import { Lock, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { Hint } from "@/components/ui/hint";
import { ModuleActivationNotice } from "@/components/admin/module-activation-notice";
import { AiSettingsFrame } from "../_lib/ai-settings-frame";
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_LABELS,
  ROLE_LABELS,
  Toggle,
  type RolePermissions,
} from "../_lib/ai-settings-shared";
import { useAiSettingsSlice } from "../_lib/use-ai-settings-slice";

const ROLES = ["viewer", "editor", "admin"] as const;
const PERMS = ["canUseAI", "canUsePlayground", "canViewLogs"] as const;

function selectPermissions(raw: Record<string, unknown>): RolePermissions {
  const stored = (raw.rolePermissions ?? {}) as Partial<RolePermissions>;
  const merged: RolePermissions = { ...DEFAULT_ROLE_PERMISSIONS };
  for (const role of ROLES) {
    if (stored[role]) merged[role] = { ...DEFAULT_ROLE_PERMISSIONS[role], ...stored[role] };
  }
  return merged;
}

export default function AdminAiAccessPage() {
  const t = useTranslations("admin.ai.pages");
  const tp = useTranslations("admin.ai.pages.access");

  // Seule clé écrite : rolePermissions. Lecture en échec : value reste null.
  const slice = useAiSettingsSlice<RolePermissions>({
    select: selectPermissions,
    toPayload: (value) => ({ rolePermissions: value }),
  });

  const aiGlobal = (slice.raw?.ai_global ?? {}) as { enabled?: unknown };
  const aiEnabled = typeof aiGlobal.enabled === "boolean" ? aiGlobal.enabled : true;
  const perms = slice.value;

  return (
    <AiSettingsFrame
      title={tp("title")}
      icon={Lock}
      status={slice.status}
      onRetry={slice.reload}
      isDirty={slice.isDirty}
      saving={slice.saving}
      onSave={slice.save}
      onDiscard={slice.discard}
    >
      {perms && (
        <div className="space-y-6 pb-24">
          <div className="rounded-lg border bg-card p-6 space-y-6" data-testid="access-card">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-blue-500" aria-hidden="true" />
              <h3 className="text-lg font-semibold">Permissions par rôle</h3>
            </div>
            {/* Coupe-circuit IA global : lecture seule, réglé depuis /admin/modules */}
            <ModuleActivationNotice enabled={aiEnabled} moduleName="Intelligence artificielle" />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b">
                    <th className="text-left py-2 pr-4 font-medium text-muted-foreground">Rôle</th>
                    {PERMS.map((perm) => (
                      <th key={perm} className="text-center py-2 px-4 font-medium text-muted-foreground">
                        {PERMISSION_LABELS[perm]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ROLES.map((role) => (
                    <tr key={role} className="border-b last:border-0">
                      <td className="py-3 pr-4 font-medium">{ROLE_LABELS[role]}</td>
                      {PERMS.map((perm) => {
                        const label = `${ROLE_LABELS[role]} : ${PERMISSION_LABELS[perm]}`;
                        return (
                          <td key={perm} className="text-center py-3 px-4">
                            <Hint label={aiEnabled ? label : t("access.disabledHint")}>
                              <Toggle
                                checked={perms[role][perm]}
                                onChange={(v) =>
                                  slice.setValue((prev) => ({ ...prev, [role]: { ...prev[role], [perm]: v } }))
                                }
                                disabled={!aiEnabled}
                                label={label}
                                testId={`perm-${role}-${perm}`}
                              />
                            </Hint>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </AiSettingsFrame>
  );
}
