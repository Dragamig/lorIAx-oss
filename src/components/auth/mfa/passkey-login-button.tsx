"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { KeyRound, Loader2, RefreshCw, TriangleAlert, X } from "lucide-react";
import {
  WebAuthnAbortService,
  browserSupportsWebAuthn,
  startAuthentication,
} from "@simplewebauthn/browser";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";

interface PasskeyLoginButtonProps {
  email: string;
  password: string;
  disabled?: boolean;
  /** Reçoit l'assertion WebAuthn sérialisée, à transmettre comme second facteur. */
  onAssertion: (assertionJson: string) => void;
}

type State = "idle" | "wait" | "failed" | "refused";

/**
 * Bouton « Utiliser une clé d'accès » de l'étape MFA de la connexion. Demande les
 * options au serveur (mot de passe vérifié), puis laisse le navigateur signer.
 */
export function PasskeyLoginButton({ email, password, disabled, onAssertion }: PasskeyLoginButtonProps) {
  const t = useTranslations("auth.mfa");
  const [state, setState] = useState<State>("idle");

  if (typeof window !== "undefined" && !browserSupportsWebAuthn()) return null;

  async function start() {
    if (state === "wait") return;
    setState("wait");
    try {
      const res = await fetch("/api/auth/mfa/passkey/login/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) {
        setState("refused");
        return;
      }
      const optionsJSON = await res.json();
      const assertion = await startAuthentication({ optionsJSON });
      setState("idle");
      onAssertion(JSON.stringify(assertion));
    } catch {
      // Annulation, délai dépassé ou refus du navigateur.
      setState("failed");
    }
  }

  function cancel() {
    WebAuthnAbortService.cancelCeremony();
    setState("idle");
  }

  return (
    <div className="space-y-2">
      {state === "wait" && (
        <div role="status" className="flex flex-col items-center gap-2 rounded-lg bg-muted p-3 text-center text-sm">
          <KeyRound className="h-6 w-6 text-primary" aria-hidden="true" />
          <p>{t("passkeyWaiting")}</p>
          <p className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {t("passkeyWaitingBusy")}
          </p>
        </div>
      )}
      {(state === "failed" || state === "refused") && (
        <div role="alert" className="flex items-start gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{state === "refused" ? t("passkeyRefused") : t("passkeyFailed")}</span>
        </div>
      )}
      {state === "wait" ? (
        <Hint label={t("passkeyCancelTip")} className="w-full">
          <Button type="button" variant="outline" className="w-full" aria-label={t("passkeyCancelTip")} onClick={cancel}>
            <X className="mr-2 h-4 w-4" aria-hidden="true" />
            {t("passkeyCancel")}
          </Button>
        </Hint>
      ) : (
        <Hint label={state === "idle" ? t("passkeyUseTip") : t("passkeyRetryTip")} className="w-full" disabled={disabled}>
          <Button
            type="button"
            variant="outline"
            className="w-full"
            aria-label={state === "idle" ? t("passkeyUseTip") : t("passkeyRetryTip")}
            disabled={disabled}
            onClick={() => void start()}
          >
            {state === "idle" ? (
              <KeyRound className="mr-2 h-4 w-4" aria-hidden="true" />
            ) : (
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
            )}
            {state === "idle" ? t("passkeyUse") : t("passkeyRetry")}
          </Button>
        </Hint>
      )}
    </div>
  );
}
