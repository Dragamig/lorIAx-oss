"use client";

import { useState, type ReactNode } from "react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { ArrowLeft, Check, KeyRound, Loader2, Lock, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Hint } from "@/components/ui/hint";
import { HelpTip } from "@/components/ui/help-tip";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { OtpInput } from "./otp-input";

export type MfaStepError = "invalid" | "locked" | null;

interface LoginMfaStepProps {
  loading: boolean;
  error: MfaStepError;
  onSubmit: (payload: { totp: string } | { backupCode: string } | { passkey: string }) => void;
  onCancel: () => void;
  /** Alternatives proposées sous le code (clé d'accès, ajoutée par un autre module). */
  extraActions?: ReactNode;
}

/** Étape « code à 6 chiffres » de la connexion, avec repli sur un code de secours. */
export function LoginMfaStep({ loading, error, onSubmit, onCancel, extraActions }: LoginMfaStepProps) {
  const t = useTranslations("auth.mfa");
  const [mode, setMode] = useState<"totp" | "backup">("totp");
  const [code, setCode] = useState("");
  const [backup, setBackup] = useState("");

  const locked = error === "locked";
  const message = error === "locked" ? t("errLocked") : error === "invalid" ? (mode === "backup" ? t("backupInvalid") : t("errInvalid")) : null;

  const verifyLabel = loading ? t("verifying") : t("verify");
  const verifyTip = loading ? t("verifyingTip") : t("verifyTip");

  function submitTotp(value: string) {
    if (value.length === 6 && !loading && !locked) onSubmit({ totp: value });
  }

  return (
    <div className="w-full max-w-md">
      <div className="mb-6 flex flex-col items-center gap-3 text-center">
        <Image src="/mascotte.svg" alt="LorIAx" width={64} height={64} priority />
        <div className="flex items-center gap-1.5">
          <h1 className="text-xl font-bold text-foreground">
            {mode === "totp" ? t("title") : t("backupTitle")}
          </h1>
          <HelpTip label={mode === "totp" ? t("subtitle") : t("backupSubtitle")} />
        </div>
      </div>

      <Card>
        <CardContent className="space-y-4 pt-6">
          {message && (
            <div role="alert" className="flex items-start gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
              {locked ? (
                <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span>{message}</span>
            </div>
          )}

          {mode === "totp" ? (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                submitTotp(code);
              }}
            >
              <OtpInput
                value={code}
                onChange={setCode}
                onComplete={submitTotp}
                invalid={error === "invalid"}
                disabled={loading || locked}
                autoFocus
              />
              <Hint label={verifyTip} disabled={loading || locked || code.length < 6} className="w-full">
                <Button
                  type="submit"
                  className="w-full"
                  aria-label={verifyTip}
                  aria-disabled={loading || locked || code.length < 6}
                  disabled={loading || locked || code.length < 6}
                >
                  {loading ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Check className="mr-2 h-4 w-4" aria-hidden="true" />
                  )}
                  {verifyLabel}
                </Button>
              </Hint>
            </form>
          ) : (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (backup.trim() && !loading && !locked) onSubmit({ backupCode: backup.trim() });
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="mfa-backup-code">{t("backupLabel")}</Label>
                <Input
                  id="mfa-backup-code"
                  value={backup}
                  onChange={(e) => setBackup(e.target.value)}
                  placeholder={t("backupPlaceholder")}
                  autoComplete="off"
                  autoFocus
                  aria-invalid={error === "invalid" || undefined}
                  disabled={loading || locked}
                />
              </div>
              <Hint label={t("backupValidateTip")} className="w-full" disabled={loading || locked || !backup.trim()}>
                <Button
                  type="submit"
                  className="w-full"
                  aria-label={t("backupValidateTip")}
                  disabled={loading || locked || !backup.trim()}
                >
                  {loading ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Check className="mr-2 h-4 w-4" aria-hidden="true" />
                  )}
                  {t("backupValidate")}
                </Button>
              </Hint>
            </form>
          )}

          <div className="flex items-center gap-3 text-xs text-muted-foreground" aria-hidden="true">
            <span className="h-px flex-1 bg-border" />
            {t("or")}
            <span className="h-px flex-1 bg-border" />
          </div>

          <div className="space-y-2">
            {extraActions}
            {mode === "totp" ? (
              <Hint label={t("useBackupTip")} className="w-full">
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  aria-label={t("useBackupTip")}
                  onClick={() => setMode("backup")}
                >
                  <KeyRound className="mr-2 h-4 w-4" aria-hidden="true" />
                  {t("useBackup")}
                </Button>
              </Hint>
            ) : (
              <Hint label={t("backTip")} className="w-full">
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  aria-label={t("backTip")}
                  onClick={() => setMode("totp")}
                >
                  <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
                  {t("back")}
                </Button>
              </Hint>
            )}
            <Hint label={t("changeAccountTip")} className="w-full">
              <Button
                type="button"
                variant="ghost"
                className="w-full"
                aria-label={t("changeAccountTip")}
                onClick={onCancel}
              >
                <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
                {t("changeAccount")}
              </Button>
            </Hint>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
