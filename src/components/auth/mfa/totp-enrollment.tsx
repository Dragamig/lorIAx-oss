"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowLeft, ArrowRight, Check, Copy, Download, Loader2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import { HelpTip } from "@/components/ui/help-tip";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ReauthRequired } from "./reauth-required";
import { OtpInput } from "./otp-input";

interface TotpEnrollmentProps {
  email: string;
  /** Faux pour un compte LDAP : pas de mot de passe à ressaisir (le serveur reste l'autorité). */
  hasLocalPassword?: boolean;
  /** Appelé à la fin de l'enrôlement (case de conservation cochée, bouton Terminer). */
  onDone: () => void;
  /** Appelé quand l'utilisateur renonce avant la fin. */
  onCancel: () => void;
}

type Step = "password" | "scan" | "verify" | "codes";

interface Begin {
  factorId: string;
  secret: string;
  qrDataUrl: string;
  emailProofRequired?: boolean;
  emailProofSent?: boolean;
}

/**
 * Enrôlement d'une application d'authentification : mot de passe, QR, code, codes
 * de secours. Réutilisable depuis l'écran obligatoire et la section Sécurité du profil.
 */
export function TotpEnrollment({ email, hasLocalPassword = true, onDone, onCancel }: TotpEnrollmentProps) {
  const t = useTranslations("auth.mfa");
  const [step, setStep] = useState<Step>("password");
  const [password, setPassword] = useState("");
  const [begin, setBegin] = useState<Begin | null>(null);
  const [code, setCode] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [codes, setCodes] = useState<string[]>([]);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reauth, setReauth] = useState(false);

  const stepIndex = { password: 1, scan: 2, verify: 3, codes: 4 }[step];

  async function post(url: string, body: unknown) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { res, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
  }

  async function startEnrollment(e: React.FormEvent) {
    e.preventDefault();
    if ((hasLocalPassword && !password) || busy) return;
    setBusy(true);
    setError(null);
    setReauth(false);
    try {
      const { res, data } = await post("/api/auth/mfa/totp/enroll", hasLocalPassword ? { password } : {});
      if (res.status === 403) {
        if (data.code === "reauth_required") setReauth(true);
        else setError(t("reauthFailed"));
        return;
      }
      if (!res.ok) throw new Error("enroll");
      setBegin(data as unknown as Begin);
      if (data.emailProofRequired && data.emailProofSent === false) toast.error(t("emailCodeNotSent"));
      setPassword("");
      setStep("scan");
    } catch {
      toast.error(t("networkError"));
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode(value: string) {
    if (!begin || busy || value.length !== 6) return;
    if (begin.emailProofRequired && emailCode.replace(/\s/g, "").length !== 6) return;
    setBusy(true);
    setError(null);
    try {
      const { res, data } = await post("/api/auth/mfa/totp/verify", {
        factorId: begin.factorId,
        code: value,
        ...(begin.emailProofRequired ? { emailCode } : {}),
      });
      if (res.status === 403 && data.code === "email_proof_required") {
        setError(t("emailCodeWrong"));
        return;
      }
      if (res.status === 400) {
        setError(t("wrongCode"));
        return;
      }
      if (!res.ok) throw new Error("verify");
      setCodes((data.backupCodes as string[] | undefined) ?? []);
      toast.success(t("activated"));
      setStep("codes");
    } catch {
      toast.error(t("networkError"));
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string, okMessage: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(okMessage);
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

  return (
    <div className="space-y-4">
      <div className="flex gap-1.5" role="img" aria-label={t("stepOf", { n: stepIndex, total: 4 })}>
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={`h-1 flex-1 rounded-full ${i <= stepIndex ? "bg-primary" : "bg-muted"}`} />
        ))}
      </div>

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
        <form onSubmit={startEnrollment} className="space-y-4">
          <div className="flex items-center gap-1.5">
            <h2 className="text-lg font-bold">{t("passwordTitle")}</h2>
            <HelpTip label={t("passwordSubtitle")} />
          </div>
          {hasLocalPassword && (
          <div className="space-y-2">
            <Label htmlFor="mfa-reauth-password">{t("passwordLabel")}</Label>
            <Input
              id="mfa-reauth-password"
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

      {step === "scan" && begin && (
        <div className="space-y-4">
          <div className="flex items-center gap-1.5">
            <h2 className="text-lg font-bold">{t("scanTitle")}</h2>
            <HelpTip label={t("scanSubtitle")} />
          </div>
          <div className="flex flex-wrap items-start gap-5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={begin.qrDataUrl} alt={t("qrAlt")} width={150} height={150} className="rounded-lg border bg-white p-1" />
            <div className="min-w-[200px] flex-1 space-y-3">
              <div className="space-y-1">
                <div className="flex items-center gap-1">
                  <Label>{t("setupKey")}</Label>
                  <HelpTip label={`${t("accountInfo", { email })} · ${t("meta")}`} />
                </div>
                <div className="flex items-center gap-2 rounded-md border bg-muted px-2 py-1.5 font-mono text-sm">
                  <span className="min-w-0 flex-1 break-all" data-testid="mfa-secret">{begin.secret}</span>
                  <Hint label={t("copyKey")}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={t("copyKey")}
                      onClick={() => copy(begin.secret, t("keyCopied"))}
                    >
                      <Copy className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </Hint>
                </div>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between">
            {cancelButton}
            <Hint label={t("nextTip")}>
              <Button type="button" aria-label={t("nextTip")} onClick={() => setStep("verify")}>
                <ArrowRight className="mr-2 h-4 w-4" aria-hidden="true" />
                {t("next")}
              </Button>
            </Hint>
          </div>
        </div>
      )}

      {step === "verify" && (
        <div className="space-y-4">
          <div className="flex items-center gap-1.5">
            <h2 className="text-lg font-bold">{t("verifyTitle")}</h2>
            <HelpTip label={t("verifySubtitle")} />
          </div>
          {begin?.emailProofRequired && (
            <div className="space-y-2">
              <div className="flex items-center gap-1">
                <Label htmlFor="mfa-email-code">{t("emailCodeLabel")}</Label>
                <HelpTip label={t("emailCodeHelp")} />
              </div>
              <Input
                id="mfa-email-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                autoFocus
                value={emailCode}
                onChange={(e) => setEmailCode(e.target.value.replace(/\D/g, ""))}
                aria-invalid={!!error || undefined}
              />
            </div>
          )}
          <OtpInput value={code} onChange={setCode} onComplete={verifyCode} invalid={!!error} disabled={busy} autoFocus={!begin?.emailProofRequired} />
          <div className="flex items-center justify-between">
            <Hint label={t("backToQr")}>
              <Button
                type="button"
                variant="ghost"
                aria-label={t("backToQr")}
                onClick={() => {
                  setError(null);
                  setCode("");
                  setStep("scan");
                }}
              >
                <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
                {t("back")}
              </Button>
            </Hint>
            <Hint label={busy ? t("verifyingTip") : t("verifyTip")} disabled={busy || code.length < 6 || (!!begin?.emailProofRequired && emailCode.length < 6)}>
              <Button
                type="button"
                aria-label={busy ? t("verifyingTip") : t("verifyTip")}
                disabled={busy || code.length < 6 || (!!begin?.emailProofRequired && emailCode.length < 6)}
                onClick={() => verifyCode(code)}
              >
                {busy ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Check className="mr-2 h-4 w-4" aria-hidden="true" />
                )}
                {busy ? t("verifying") : t("verify")}
              </Button>
            </Hint>
          </div>
        </div>
      )}

      {step === "codes" && (
        <div className="space-y-4">
          <div className="flex items-start gap-2 rounded-lg bg-muted p-3 text-sm">
            <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t("activated")}</span>
          </div>
          <div>
            <h2 className="text-lg font-bold">{t("codesTitle")}</h2>
            <p className="text-sm text-muted-foreground">{t("codesSubtitle")}</p>
          </div>
          {codes.length > 0 && (
            <ul aria-label={t("codesLabel")} className="grid grid-cols-2 gap-2">
              {codes.map((c) => (
                <li key={c}>
                  <code className="block rounded-md border bg-muted px-2 py-1 text-center font-mono text-sm">{c}</code>
                </li>
              ))}
            </ul>
          )}
          {codes.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <Hint label={t("downloadTip")}>
                <Button type="button" variant="outline" aria-label={t("downloadTip")} onClick={downloadCodes}>
                  <Download className="mr-2 h-4 w-4" aria-hidden="true" />
                  {t("download")}
                </Button>
              </Hint>
              <Hint label={t("copyTip")}>
                <Button
                  type="button"
                  variant="outline"
                  aria-label={t("copyTip")}
                  onClick={() => copy(codes.join("\n"), t("codesCopied"))}
                >
                  <Copy className="mr-2 h-4 w-4" aria-hidden="true" />
                  {t("copy")}
                </Button>
              </Hint>
            </div>
          )}
          <label className="flex min-h-6 cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-[18px] w-[18px]"
              checked={ack}
              onChange={(e) => setAck(e.target.checked)}
            />
            {t("ack")}
          </label>
          <div className="flex justify-end">
            <Hint label={ack ? t("finishTip") : t("finishDisabledTip")} disabled={!ack}>
              <Button
                type="button"
                aria-label={ack ? t("finishTip") : t("finishDisabledTip")}
                disabled={!ack}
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
