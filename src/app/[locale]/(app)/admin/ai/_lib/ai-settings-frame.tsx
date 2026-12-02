"use client";

import type { ReactNode } from "react";
import { Loader2, RefreshCw, Undo2, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import { AdminSaveBar } from "@/components/admin/floating-save-button";
import { UnsavedChangesDialog } from "@/components/admin/unsaved-changes-dialog";
import { useUnsavedChangesGuard } from "@/hooks/use-unsaved-changes-guard";

export interface AiSettingsFrameProps {
  title: string;
  icon: LucideIcon;
  status: "loading" | "ready" | "error";
  onRetry: () => void;
  isDirty: boolean;
  saving: boolean;
  onSave: () => Promise<boolean> | boolean | void;
  onDiscard: () => void;
  /** Saisie invalide : bloque l'enregistrement, ce texte devient l'info-bulle. */
  blockedHint?: string;
  children: ReactNode;
}

function Heading({ title, icon: Icon }: { title: string; icon: LucideIcon }) {
  return (
    <div className="flex items-center gap-2">
      <Icon className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
      <h2 className="text-lg font-semibold text-foreground">{title}</h2>
    </div>
  );
}

export function AiSettingsFrame({
  title,
  icon,
  status,
  onRetry,
  isDirty,
  saving,
  onSave,
  onDiscard,
  blockedHint,
  children,
}: AiSettingsFrameProps) {
  const t = useTranslations("admin.ai.pages");
  const guard = useUnsavedChangesGuard(status === "ready" && isDirty);

  if (status === "loading") {
    return (
      <div className="space-y-4" role="status" aria-live="polite">
        <Heading title={title} icon={icon} />
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {t("loading")}
        </div>
        <div className="space-y-3" aria-hidden="true">
          <div className="h-16 animate-pulse rounded-lg bg-muted" />
          <div className="h-16 animate-pulse rounded-lg bg-muted" />
        </div>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="space-y-4">
        <Heading title={title} icon={icon} />
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3"
        >
          <p className="text-sm text-foreground">{t("loadError")}</p>
          <Hint label={t("retryHint")}>
            <Button type="button" variant="outline" onClick={onRetry} aria-label={t("retry")}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              {t("retry")}
            </Button>
          </Hint>
        </div>
      </div>
    );
  }

  const discardDisabled = !isDirty || saving;
  const discardLabel = discardDisabled && !saving ? t("discardNothing") : t("discardHint");

  return (
    <div>
      <AdminSaveBar
        title={title}
        isDirty={isDirty}
        saving={saving}
        onSave={() => void onSave()}
        blockedHint={blockedHint}
      >
        <Hint label={discardLabel} disabled={discardDisabled} align="end">
          <Button
            type="button"
            variant="outline"
            onClick={onDiscard}
            disabled={discardDisabled}
            aria-label={t("discard")}
          >
            <Undo2 className="h-4 w-4" aria-hidden="true" />
            {t("discard")}
          </Button>
        </Hint>
      </AdminSaveBar>
      <div className="pt-6">{children}</div>
      <UnsavedChangesDialog
        open={guard.confirmOpen}
        onStay={guard.cancelLeave}
        onLeave={guard.confirmLeave}
        onSaveAndLeave={async () => {
          const ok = await onSave();
          if (ok !== false) guard.confirmLeave();
        }}
      />
    </div>
  );
}
