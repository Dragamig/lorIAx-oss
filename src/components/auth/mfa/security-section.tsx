"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import {
  Check,
  Copy,
  Download,
  KeyRound,
  Loader2,
  RefreshCw,
  Shield,
  ShieldAlert,
  Smartphone,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import { HelpTip } from "@/components/ui/help-tip";
import { ReauthRequired } from "./reauth-required";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { TotpEnrollment } from "./totp-enrollment";
import { PasskeyEnrollment } from "./passkey-enrollment";

interface Factor {
  id: string;
  type: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

interface FactorsPayload {
  factors: Factor[];
  backupCodesRemaining: number;
  required: boolean;
  /** Absent ou vrai : mot de passe exigé. Faux (compte LDAP) : ré-authentification récente côté serveur. */
  hasLocalPassword?: boolean;
}

type Load = { state: "loading" } | { state: "error" } | { state: "ready"; data: FactorsPayload };

type Panel =
  | { kind: "none" }
  | { kind: "remove"; factor: Factor }
  | { kind: "regen" }
  | { kind: "codes"; codes: string[] };

const formatDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "long" });

/**
 * Section Sécurité du profil : méthodes MFA, ajout d'une application,
 * retrait et régénération des codes de secours (mot de passe requis).
 */
export function SecuritySection({ email }: { email: string }) {
  const t = useTranslations("auth.mfaProfile");
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [enrolling, setEnrolling] = useState<"totp" | "passkey" | null>(null);
  const [panel, setPanel] = useState<Panel>({ kind: "none" });
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reauth, setReauth] = useState(false);

  const needsPassword = !(load.state === "ready" && load.data.hasLocalPassword === false);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/mfa/factors");
      if (!res.ok) throw new Error("load");
      setLoad({ state: "ready", data: (await res.json()) as FactorsPayload });
    } catch {
      setLoad({ state: "error" });
    }
  }, []);

  useEffect(() => {
    // Chargement initial : la mise à jour d'état suit la réponse réseau.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  function closePanel() {
    setPanel({ kind: "none" });
    setPassword("");
    setError(null);
    setReauth(false);
  }

  function rejectReauth(code?: string) {
    if (code === "reauth_required") setReauth(true);
    else setError(t("reauthFailed"));
  }

  async function confirmRemove(factor: Factor) {
    if ((needsPassword && !password) || busy) return;
    setBusy(true);
    setError(null);
    setReauth(false);
    try {
      const res = await fetch(`/api/auth/mfa/factors/${factor.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(needsPassword ? { password } : {}),
      });
      const data = (await res.json().catch(() => ({}))) as { code?: string };
      if (res.status === 403) return rejectReauth(data.code);
      if (res.status === 409 && data.code === "last_factor") return setError(t("lastFactor"));
      if (!res.ok) throw new Error("remove");
      toast.success(t("removed", { name: factor.name }));
      closePanel();
      await refresh();
    } catch {
      toast.error(t("networkError"));
    } finally {
      setBusy(false);
    }
  }

  async function confirmRegen() {
    if ((needsPassword && !password) || busy) return;
    setBusy(true);
    setError(null);
    setReauth(false);
    try {
      const res = await fetch("/api/auth/mfa/backup-codes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(needsPassword ? { password } : {}),
      });
      if (res.status === 403) return rejectReauth(((await res.json().catch(() => ({}))) as { code?: string }).code);
      if (!res.ok) throw new Error("regen");
      const data = (await res.json()) as { backupCodes: string[] };
      setPassword("");
      setPanel({ kind: "codes", codes: data.backupCodes });
      toast.success(t("regenerated"));
      await refresh();
    } catch {
      toast.error(t("networkError"));
    } finally {
      setBusy(false);
    }
  }

  async function copyCodes(codes: string[]) {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      toast.success(t("codesCopied"));
    } catch {
      toast.error(t("networkError"));
    }
  }

  function downloadCodes(codes: string[]) {
    const body = `${t("codesFileHeader")}\n${email}\n\n${codes.join("\n")}\n`;
    const url = URL.createObjectURL(new Blob([body], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "loriax-codes-de-secours.txt";
    a.click();
    URL.revokeObjectURL(url);
    toast.success(t("codesDownloaded"));
  }

  if (enrolling) {
    return (
      <section aria-labelledby="mfa-security-title" className="space-y-4">
        <h2 id="mfa-security-title" className="text-lg font-semibold">{t("title")}</h2>
        <div className="max-w-md rounded-lg border bg-card p-4">
          {enrolling === "passkey" ? (
            <PasskeyEnrollment
              email={email}
              hasLocalPassword={needsPassword}
              onCancel={() => setEnrolling(null)}
              onDone={() => {
                setEnrolling(null);
                void refresh();
              }}
            />
          ) : (
            <TotpEnrollment
              email={email}
              hasLocalPassword={needsPassword}
              onCancel={() => setEnrolling(null)}
              onDone={() => {
                setEnrolling(null);
                void refresh();
              }}
            />
          )}
        </div>
      </section>
    );
  }

  const data = load.state === "ready" ? load.data : null;
  const count = data?.factors.length ?? 0;
  const lastLocked = !!data?.required && count <= 1;

  return (
    <section aria-labelledby="mfa-security-title" className="space-y-4">
      <header className="flex items-center gap-1.5">
        <h2 id="mfa-security-title" className="text-lg font-semibold">{t("title")}</h2>
        <HelpTip label={t("subtitle")} />
      </header>

      {load.state === "loading" && (
        <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {t("loading")}
        </div>
      )}

      {load.state === "error" && (
        <div role="alert" className="flex items-center gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">{t("loadError")}</span>
          <Hint label={t("retryTip")}>
            <Button type="button" variant="outline" size="sm" aria-label={t("retryTip")} onClick={() => { setLoad({ state: "loading" }); void refresh(); }}>
              <RefreshCw className="mr-1.5 h-4 w-4" aria-hidden="true" />
              {t("retry")}
            </Button>
          </Hint>
        </div>
      )}

      {data && (
        <>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium ${count > 0 ? "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400" : "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400"}`}>
              {count > 0 ? <Shield className="h-3 w-3" aria-hidden="true" /> : <ShieldAlert className="h-3 w-3" aria-hidden="true" />}
              {count > 0 ? t("active") : t("inactive")}
            </span>
            <span className="inline-flex items-center rounded-full bg-muted px-2.5 py-1 font-medium">
              {data.required ? t("requiredRole") : t("optionalRole")}
            </span>
          </div>

          <div className="rounded-lg border bg-card">
            <div className="flex items-center justify-between gap-2 border-b p-3">
              <h3 className="text-sm font-semibold">{t("methodsTitle")}</h3>
              <div className="flex flex-wrap gap-2">
                <Hint label={t("addPasskeyTip")}>
                  <Button type="button" size="sm" variant="outline" aria-label={t("addPasskeyTip")} onClick={() => setEnrolling("passkey")}>
                    <KeyRound className="mr-1.5 h-4 w-4" aria-hidden="true" />
                    {t("addPasskey")}
                  </Button>
                </Hint>
                <Hint label={t("addTotpTip")}>
                  <Button type="button" size="sm" aria-label={t("addTotpTip")} onClick={() => setEnrolling("totp")}>
                    <Smartphone className="mr-1.5 h-4 w-4" aria-hidden="true" />
                    {t("addTotp")}
                  </Button>
                </Hint>
              </div>
            </div>
            {count === 0 ? (
              <div className="flex flex-col items-center gap-1 p-8 text-center text-sm text-muted-foreground">
                <ShieldAlert className="h-8 w-8" aria-hidden="true" />
                <p className="font-medium text-foreground">{t("emptyTitle")}</p>
                <p>{t("emptyBody")}</p>
              </div>
            ) : (
              <ul>
                {data.factors.map((f) => (
                  <li key={f.id} className="flex items-center gap-3 border-b p-3 last:border-0">
                    {f.type === "passkey" ? (
                      <KeyRound className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    ) : (
                      <Smartphone className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">
                        {f.name}{" "}
                        <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-normal">{f.type === "passkey" ? t("typePasskey") : t("typeTotp")}</span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {t("added", { date: formatDate(f.createdAt) })} ·{" "}
                        {t("lastUsed", { date: f.lastUsedAt ? formatDate(f.lastUsedAt) : t("neverUsed") })}
                      </p>
                    </div>
                    <Hint label={lastLocked ? t("removeLastTip") : t("removeTip")} disabled={lastLocked} align="end">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="min-h-6 min-w-6 text-destructive"
                        aria-label={t("removeAria", { name: f.name })}
                        disabled={lastLocked}
                        onClick={() => setPanel({ kind: "remove", factor: f })}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </Hint>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 rounded-lg border bg-card p-3">
            <div>
              <h3 className="text-sm font-semibold">{t("backupTitle")}</h3>
              <p className="text-xs text-muted-foreground">
                {data.backupCodesRemaining > 0 ? t("backupRemaining", { n: data.backupCodesRemaining }) : t("backupNone")}
              </p>
            </div>
            <Hint label={count > 0 ? t("regenTip") : t("regenNoFactorTip")} disabled={count === 0} align="end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={count > 0 ? t("regenTip") : t("regenNoFactorTip")}
                disabled={count === 0}
                onClick={() => setPanel({ kind: "regen" })}
              >
                <RefreshCw className="mr-1.5 h-4 w-4" aria-hidden="true" />
                {t("regen")}
              </Button>
            </Hint>
          </div>
        </>
      )}

      <Dialog open={panel.kind === "remove" || panel.kind === "regen"} onOpenChange={(o) => !o && closePanel()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{panel.kind === "remove" ? t("removeTitle") : t("regenTitle")}</DialogTitle>
          </DialogHeader>
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (panel.kind === "remove") void confirmRemove(panel.factor);
              else void confirmRegen();
            }}
          >
            <p className="text-sm text-muted-foreground">
              {panel.kind === "remove" ? t("removeBody", { name: panel.factor.name }) : t("regenBody")}
            </p>
            {needsPassword && (
            <div className="grid gap-1.5">
              <Label htmlFor="mfa-profile-password">{t("password")}</Label>
              <Input
                id="mfa-profile-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            )}
            {reauth && (
              <ReauthRequired message={t("reauthRequired")} actionLabel={t("reauthLogin")} actionTip={t("reauthLoginTip")} />
            )}
            {error && (
              <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
                <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                {error}
              </div>
            )}
            <DialogFooter>
              <Hint label={t("cancelTip")}>
                <Button type="button" variant="outline" aria-label={t("cancelTip")} onClick={closePanel}>
                  <X className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  {t("cancel")}
                </Button>
              </Hint>
              <Hint label={panel.kind === "remove" ? t("removeConfirmTip") : t("regenConfirmTip")}>
                <Button
                  type="submit"
                  variant={panel.kind === "remove" ? "destructive" : "default"}
                  aria-label={panel.kind === "remove" ? t("removeConfirmTip") : t("regenConfirmTip")}
                  disabled={(needsPassword && !password) || busy}
                >
                  {busy ? (
                    <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : panel.kind === "remove" ? (
                    <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  ) : (
                    <RefreshCw className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  )}
                  {panel.kind === "remove" ? t("removeConfirm") : t("regenConfirm")}
                </Button>
              </Hint>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={panel.kind === "codes"} onOpenChange={(o) => !o && closePanel()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("newCodesTitle")}</DialogTitle>
          </DialogHeader>
          {panel.kind === "codes" && (
            <div className="grid gap-3">
              <p className="text-sm text-muted-foreground">{t("newCodesBody")}</p>
              <ul className="grid grid-cols-2 gap-2">
                {panel.codes.map((c) => (
                  <li key={c}>
                    <code className="block rounded-md border bg-muted px-2 py-1 text-center font-mono text-sm">{c}</code>
                  </li>
                ))}
              </ul>
              <DialogFooter>
                <Hint label={t("downloadTip")}>
                  <Button type="button" variant="outline" aria-label={t("downloadTip")} onClick={() => downloadCodes(panel.codes)}>
                    <Download className="mr-1.5 h-4 w-4" aria-hidden="true" />
                    {t("download")}
                  </Button>
                </Hint>
                <Hint label={t("copyTip")}>
                  <Button type="button" variant="outline" aria-label={t("copyTip")} onClick={() => void copyCodes(panel.codes)}>
                    <Copy className="mr-1.5 h-4 w-4" aria-hidden="true" />
                    {t("copy")}
                  </Button>
                </Hint>
                <Hint label={t("doneTip")}>
                  <Button type="button" aria-label={t("doneTip")} onClick={closePanel}>
                    <Check className="mr-1.5 h-4 w-4" aria-hidden="true" />
                    {t("done")}
                  </Button>
                </Hint>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
