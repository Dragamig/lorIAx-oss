"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Download,
  KeyRound,
  Loader2,
  RefreshCw,
  TriangleAlert,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  WebAuthnAbortService,
  browserSupportsWebAuthn,
  startRegistration,
} from "@simplewebauthn/browser";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import { HelpTip } from "@/components/ui/help-tip";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ReauthRequired } from "./reauth-required";

interface PasskeyEnrollmentProps {
  email: string;
  /** Faux pour un compte LDAP : pas de mot de passe à ressaisir (le serveur reste l'autorité). */
  hasLocalPassword?: boolean;
  /** Appelé à la fin de l'enrôlement. */
  onDone: () => void;
  /** Appelé quand l'utilisateur renonce avant la fin. */
  onCancel: () => void;
}

type Step = "password" | "name" | "wait" | "fail" | "done";

/**
 * Enrôlement d'une clé d'accès : mot de passe, nom, validation par le navigateur,
 * puis codes de secours si c'est le premier facteur du compte.
 */
export function PasskeyEnrollment({ email, hasLocalPassword = true, onDone, onCancel }: PasskeyEnrollmentProps) {
  const t = useTranslations("auth.mfa");
  const [step, setStep] = useState<Step>("password");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [options, setOptions] = useState<unknown>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reauth, setReauth] = useState(false);

  const supported = typeof window === "undefined" || browserSupportsWebAuthn();
  const finalName = name.trim() || t("passkeyDefaultName");

  async function post(url: string, body: unknown) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { res, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
  }

  async function requestOptions(e: React.FormEvent) {
    e.preventDefault();
    if ((hasLocalPassword && !password) || busy) return;
    setBusy(true);
    setError(null);
    setReauth(false);
    try {
      const { res, data } = await post("/api/auth/mfa/passkey/register/options", hasLocalPassword ? { password } : {});
      if (res.status === 403) {
        if (data.code === "reauth_required") setReauth(true);
        else setError(t("reauthFailed"));
        return;
      }
      if (!res.ok) throw new Error("options");
      setOptions(data);
      if (data.emailProofRequired && data.emailProofSent === false) toast.error(t("emailCodeNotSent"));
      setPassword("");
      setStep("name");
    } catch {
      toast.error(t("networkError"));
    } finally {
      setBusy(false);
    }
  }

  const proofRequired = !!(options as { emailProofRequired?: boolean } | null)?.emailProofRequired;
  const proofMissing = proofRequired && emailCode.length < 6;

  async function register() {
    if (!options || busy || proofMissing) return;
    setBusy(true);
    setError(null);
    setStep("wait");
    try {
      let response;
      try {
        response = await startRegistration({ optionsJSON: options as never });
      } catch {
        setStep("fail");
        return;
      }
      const { res, data } = await post("/api/auth/mfa/passkey/register/verify", {
        response,
        name: finalName,
        ...(proofRequired ? { emailCode } : {}),
      });
      if (res.status === 403 && data.code === "email_proof_required") {
        setError(t("emailCodeWrong"));
        setStep("name");
        return;
      }
      if (!res.ok) {
        // Le défi est consommé : il faut de nouvelles options pour réessayer.
        setOptions(null);
        setStep("fail");
        return;
      }
      setCodes((data.backupCodes as string[] | undefined) ?? []);
      toast.success(t("toastPasskeyAdded"));
      setStep("done");
    } catch {
      toast.error(t("networkError"));
      setStep("fail");
    } finally {
      setBusy(false);
    }
  }

  function cancelWait() {
    WebAuthnAbortService.cancelCeremony();
    setStep("name");
  }

  async function retry() {
    if (options) return register();
    // Nouveau défi : le mot de passe est redemandé.
    setStep("password");
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t("codesCopied"));
    } catch {
      toast.error(t("networkError"));
    }
  }

  function downloadCodes() {
    const body = `${t("codesFileHeader")}\n${email}\n\n${codes.join("\n")}\n`;
    const url = URL.createObjectURL(new Blob([body], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "loriax-codes-de-secours.txt";
    a.click();
    URL.revokeObjectURL(url);
    toast.success(t("codesDownloaded"));
  }

  const cancelButton = (
    <Hint label={t("cancelTip")}>
      <Button type="button" variant="ghost" aria-label={t("cancelTip")} onClick={onCancel}>
        <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
        {t("cancel")}
      </Button>
    </Hint>
  );

  if (!supported) {
    return (
      <div className="space-y-4">
        <div role="alert" className="flex items-start gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t("passkeyUnsupported")}</span>
        </div>
        {cancelButton}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {reauth && (
        <ReauthRequired message={t("reauthRequired")} actionLabel={t("reauthLogin")} actionTip={t("reauthLoginTip")} />
      )}

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {step === "password" && (
        <form onSubmit={requestOptions} className="space-y-4">
          <div className="flex items-center gap-1.5">
            <h2 className="text-lg font-bold">{t("passwordTitle")}</h2>
            <HelpTip label={t("passwordSubtitle")} />
          </div>
          {hasLocalPassword && (
          <div className="space-y-2">
            <Label htmlFor="passkey-reauth-password">{t("passwordLabel")}</Label>
            <Input
              id="passkey-reauth-password"
              type="password"
              autoComplete="current-password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={!!error || undefined}
            />
          </div>
          )}
          <div className="flex items-center justify-between">
            {cancelButton}
            <Hint label={t("continueTip")} disabled={(hasLocalPassword && !password) || busy}>
              <Button type="submit" aria-label={t("continueTip")} disabled={(hasLocalPassword && !password) || busy}>
                {busy ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <ArrowRight className="mr-2 h-4 w-4" aria-hidden="true" />
                )}
                {t("continue")}
              </Button>
            </Hint>
          </div>
        </form>
      )}

      {step === "name" && (
        <div className="space-y-4">
          <div className="flex items-center gap-1.5">
            <h2 className="text-lg font-bold">{t("passkeyNameTitle")}</h2>
            <HelpTip label={t("passkeyNameSubtitle")} />
          </div>
          <div className="space-y-2">
            <div className="flex items-center gap-1">
              <Label htmlFor="passkey-name">{t("passkeyNameLabel")}</Label>
              <HelpTip label={t("passkeyBrowserInfo")} />
            </div>
            <Input
              id="passkey-name"
              value={name}
              maxLength={40}
              placeholder={t("passkeyNamePlaceholder")}
              autoFocus
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          {proofRequired && (
            <div className="space-y-2">
              <div className="flex items-center gap-1">
                <Label htmlFor="passkey-email-code">{t("emailCodeLabel")}</Label>
                <HelpTip label={t("emailCodeHelp")} />
              </div>
              <Input
                id="passkey-email-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={emailCode}
                onChange={(e) => setEmailCode(e.target.value.replace(/\D/g, ""))}
                aria-invalid={!!error || undefined}
              />
            </div>
          )}
          <div className="flex items-center justify-between">
            {cancelButton}
            <Hint label={t("passkeySaveTip")}>
              <Button type="button" aria-label={t("passkeySaveTip")} disabled={busy || proofMissing} onClick={() => void register()}>
                <KeyRound className="mr-2 h-4 w-4" aria-hidden="true" />
                {t("passkeySave")}
              </Button>
            </Hint>
          </div>
        </div>
      )}

      {step === "wait" && (
        <div className="space-y-4">
          <div className="flex items-center gap-1.5">
            <h2 className="text-lg font-bold">{t("passkeyWaitTitle")}</h2>
            <HelpTip label={t("passkeyWaitSubtitle")} />
          </div>
          <div role="status" className="flex flex-col items-center gap-2 py-4 text-sm text-muted-foreground">
            <KeyRound className="h-7 w-7 text-primary" aria-hidden="true" />
            <span className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              {t("passkeyWaitingBusy")}
            </span>
          </div>
          <Hint label={t("passkeyCancelTip")}>
            <Button type="button" variant="ghost" aria-label={t("passkeyCancelTip")} onClick={cancelWait}>
              <X className="mr-2 h-4 w-4" aria-hidden="true" />
              {t("passkeyCancel")}
            </Button>
          </Hint>
        </div>
      )}

      {step === "fail" && (
        <div className="space-y-4">
          <h2 className="text-lg font-bold">{t("passkeyFailTitle")}</h2>
          <div role="alert" className="flex items-start gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t("passkeyFailBody")}</span>
          </div>
          <div className="flex items-center justify-between">
            {cancelButton}
            <Hint label={t("passkeyRetryTip")}>
              <Button type="button" aria-label={t("passkeyRetryTip")} onClick={() => void retry()}>
                <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
                {t("passkeyRetry")}
              </Button>
            </Hint>
          </div>
        </div>
      )}

      {step === "done" && (
        <div className="space-y-4">
          <div className="flex items-start gap-2 rounded-lg bg-muted p-3 text-sm">
            <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t("passkeyAdded", { name: finalName })}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <h2 className="text-lg font-bold">{codes.length > 0 ? t("codesTitle") : t("passkeyDoneTitle")}</h2>
            {codes.length === 0 && <HelpTip label={t("passkeyDoneSubtitle")} />}
          </div>
          {codes.length > 0 && <p className="text-sm text-muted-foreground">{t("codesSubtitle")}</p>}
          {codes.length > 0 && (
            <>
              <ul aria-label={t("codesLabel")} className="grid grid-cols-2 gap-2">
                {codes.map((c) => (
                  <li key={c}>
                    <code className="block rounded-md border bg-muted px-2 py-1 text-center font-mono text-sm">{c}</code>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                <Hint label={t("downloadTip")}>
                  <Button type="button" variant="outline" aria-label={t("downloadTip")} onClick={downloadCodes}>
                    <Download className="mr-2 h-4 w-4" aria-hidden="true" />
                    {t("download")}
                  </Button>
                </Hint>
                <Hint label={t("copyTip")}>
                  <Button type="button" variant="outline" aria-label={t("copyTip")} onClick={() => void copy(codes.join("\n"))}>
                    <Copy className="mr-2 h-4 w-4" aria-hidden="true" />
                    {t("copy")}
                  </Button>
                </Hint>
              </div>
              <label className="flex min-h-6 cursor-pointer items-center gap-2 text-sm">
                <input type="checkbox" className="h-[18px] w-[18px]" checked={ack} onChange={(e) => setAck(e.target.checked)} />
                {t("ack")}
              </label>
            </>
          )}
          <div className="flex justify-end">
            <Hint
              label={codes.length === 0 || ack ? t("finishTip") : t("finishDisabledTip")}
              disabled={codes.length > 0 && !ack}
            >
              <Button
                type="button"
                aria-label={codes.length === 0 || ack ? t("finishTip") : t("finishDisabledTip")}
                disabled={codes.length > 0 && !ack}
                onClick={onDone}
              >
                <Check className="mr-2 h-4 w-4" aria-hidden="true" />
                {t("finish")}
              </Button>
            </Hint>
          </div>
        </div>
      )}
    </div>
  );
}
