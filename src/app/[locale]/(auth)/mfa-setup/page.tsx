"use client";

import { useEffect, useState } from "react";
import { getSession } from "next-auth/react";
import { useLocale, useTranslations } from "next-intl";
import Image from "next/image";
import { ArrowRight, LogOut, Lock, KeyRound, ShieldAlert, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Hint } from "@/components/ui/hint";
import { HelpTip } from "@/components/ui/help-tip";
import { PasskeyEnrollment } from "@/components/auth/mfa/passkey-enrollment";
import { TotpEnrollment } from "@/components/auth/mfa/totp-enrollment";
import { signOutAndClearClientData } from "@/lib/offline/clear-client-data";

/**
 * Écran bloquant d'enrôlement obligatoire (V6.3.3) : un admin ou super_admin
 * sans facteur n'accède à rien d'autre tant qu'il n'a pas activé une méthode.
 */
export default function MfaSetupPage() {
  const t = useTranslations("auth.mfa");
  const locale = useLocale();
  // Cette page vit hors du SessionProvider de l'application : lecture directe de la session.
  const [email, setEmail] = useState("");
  useEffect(() => {
    void getSession().then((s) => setEmail(s?.user?.email ?? ""));
  }, []);
  const [hasLocalPassword, setHasLocalPassword] = useState(true);
  useEffect(() => {
    fetch("/api/auth/mfa/factors")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { hasLocalPassword?: boolean } | null) => setHasLocalPassword(d?.hasLocalPassword !== false))
      .catch(() => {});
  }, []);
  const [enrolling, setEnrolling] = useState<"totp" | "passkey" | null>(null);

  async function handleDone() {
    // Le serveur a confirmé le facteur : on relit la session (le rappel jwt relit
    // l'obligation en base et ré-émet le cookie) avant d'ouvrir l'application.
    const fresh = (await getSession().catch(() => null)) as { user?: { mfaEnrollRequired?: boolean } } | null;
    // Fail-closed : sans session ou avec l'obligation encore portée, on ne navigue pas
    // (le proxy renverrait ici sans rien dire) et on le signale.
    if (!fresh?.user || fresh.user.mfaEnrollRequired === true) {
      toast.error(t("sessionNotRefreshed"));
      return;
    }
    toast.success(t("enrolled"));
    // Navigation complète : repart du cookie à jour, sans cache de routeur ni redirection mémorisée.
    window.location.assign(`/${locale}`);
  }

  async function handleLogout() {
    await signOutAndClearClientData({ callbackUrl: "/login" });
  }

  return (
    <div className="flex flex-1 items-center justify-center px-4 py-8">
      <Card className="w-full max-w-xl">
        <CardContent className="space-y-5 pt-6">
          <div className="flex items-center gap-2 font-bold">
            <Image src="/mascotte.svg" alt="LorIAx" width={28} height={28} />
            LorIAx
          </div>

          <div role="alert" className="flex items-start gap-3 rounded-lg bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="flex flex-1 items-center gap-1.5">
              <strong>{t("requiredTitle")}</strong>
              <HelpTip label={t("requiredBody")} />
            </div>
          </div>

          {enrolling === "totp" ? (
            <TotpEnrollment
              email={email}
              hasLocalPassword={hasLocalPassword}
              onDone={handleDone}
              onCancel={() => setEnrolling(null)}
            />
          ) : enrolling === "passkey" ? (
            <PasskeyEnrollment
              email={email}
              hasLocalPassword={hasLocalPassword}
              onDone={handleDone}
              onCancel={() => setEnrolling(null)}
            />
          ) : (
            <>
              <div className="flex items-center gap-1.5">
                <h1 className="text-xl font-bold">{t("chooseTitle")}</h1>
                <HelpTip label={t("chooseSubtitle")} />
              </div>
              <div className="flex items-center gap-3 rounded-[10px] border p-3">
                <Smartphone className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <strong className="text-sm">{t("totpName")}</strong>
                    <HelpTip label={t("totpDesc")} />
                  </span>
                </div>
                <Hint label={t("configureTotpTip")} align="end">
                  <Button type="button" aria-label={t("configureTotpTip")} onClick={() => setEnrolling("totp")}>
                    <ArrowRight className="mr-2 h-4 w-4" aria-hidden="true" />
                    {t("configure")}
                  </Button>
                </Hint>
              </div>
              <div className="flex items-center gap-3 rounded-[10px] border p-3">
                <KeyRound className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <strong className="text-sm">{t("passkeyName")}</strong>
                    <HelpTip label={t("passkeyDesc")} />
                  </span>
                </div>
                <Hint label={t("configurePasskeyTip")} align="end">
                  <Button type="button" aria-label={t("configurePasskeyTip")} onClick={() => setEnrolling("passkey")}>
                    <ArrowRight className="mr-2 h-4 w-4" aria-hidden="true" />
                    {t("configure")}
                  </Button>
                </Hint>
              </div>
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2.5 py-1 text-xs text-amber-700 dark:text-amber-400">
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("blockedBadge")}
                </span>
                <Hint label={t("logoutTip")} align="end">
                  <Button type="button" variant="ghost" aria-label={t("logoutTip")} onClick={handleLogout}>
                    <LogOut className="mr-2 h-4 w-4" aria-hidden="true" />
                    {t("logout")}
                  </Button>
                </Hint>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
