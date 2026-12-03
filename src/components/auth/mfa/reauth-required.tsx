"use client";

import { LogIn, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import { signOutAndClearClientData } from "@/lib/offline/clear-client-data";

interface ReauthRequiredProps {
  /** Message expliquant que la connexion est trop ancienne. */
  message: string;
  /** Libellé du bouton (« Se reconnecter »). */
  actionLabel: string;
  /** Info-bulle et nom accessible du bouton. */
  actionTip: string;
}

/** Page courante, à retrouver après la reconnexion. */
export function reauthLoginUrl(): string {
  const current = `${window.location.pathname}${window.location.search}`;
  return `/login?callbackUrl=${encodeURIComponent(current)}`;
}

/**
 * Réponse 403 `reauth_required` : le compte n'a pas de mot de passe local et sa
 * connexion est trop ancienne. Propose de se reconnecter, puis de revenir ici.
 */
export function ReauthRequired({ message, actionLabel, actionTip }: ReauthRequiredProps) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
      <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">{message}</span>
      <Hint label={actionTip}>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={actionTip}
          onClick={() => void signOutAndClearClientData({ callbackUrl: reauthLoginUrl() })}
        >
          <LogIn className="mr-1.5 h-4 w-4" aria-hidden="true" />
          {actionLabel}
        </Button>
      </Hint>
    </div>
  );
}
