"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Laptop, Loader2, LogOut, RefreshCw, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";

interface SessionRow {
  id: string;
  userAgent: string | null;
  ip: string | null;
  lastSeenAt: string;
  current: boolean;
}

type Load = { state: "loading" } | { state: "error" } | { state: "ready"; sessions: SessionRow[] };

/** Nom d'appareil lisible tiré de l'agent utilisateur (navigateur et système). */
function deviceLabel(ua: string | null, fallback: string): string {
  if (!ua) return fallback;
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : null;
  const os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : null;
  return [browser, os].filter(Boolean).join(" · ") || fallback;
}

/** Appareils connectés du profil : liste des sessions actives et révocation d'une session. */
export function SessionsSection() {
  const t = useTranslations("auth.sessionsProfile");
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [busyId, setBusyId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/sessions");
      if (!res.ok) throw new Error("load");
      const data = (await res.json()) as { sessions: SessionRow[] };
      setLoad({ state: "ready", sessions: data.sessions });
    } catch {
      setLoad({ state: "error" });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function revoke(row: SessionRow) {
    if (busyId) return;
    setBusyId(row.id);
    try {
      const res = await fetch("/api/auth/sessions", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: row.id }),
      });
      if (!res.ok) throw new Error("revoke");
      toast.success(t("revoked"));
      if (row.current) {
        window.location.href = "/login";
        return;
      }
      await refresh();
    } catch {
      toast.error(t("revokeError"));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section aria-labelledby="sessions-title" className="space-y-3">
      <h2 id="sessions-title" className="text-lg font-semibold">{t("title")}</h2>
      {load.state === "loading" && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {t("loading")}
        </p>
      )}
      {load.state === "error" && (
        <div role="alert" className="flex items-center gap-2 rounded-md border border-destructive/40 p-3 text-sm">
          <TriangleAlert className="h-4 w-4 text-destructive" aria-hidden="true" />
          <span className="flex-1">{t("loadError")}</span>
          <Hint label={t("retryTip")}>
            <Button type="button" variant="outline" size="sm" aria-label={t("retryTip")} onClick={() => { setLoad({ state: "loading" }); void refresh(); }}>
              <RefreshCw className="mr-1.5 h-4 w-4" aria-hidden="true" />
              {t("retry")}
            </Button>
          </Hint>
        </div>
      )}
      {load.state === "ready" && load.sessions.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      )}
      {load.state === "ready" && load.sessions.length > 0 && (
        <ul className="divide-y rounded-md border">
          {load.sessions.map((s) => (
            <li key={s.id} className="flex items-center gap-3 p-3">
              <Laptop className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {deviceLabel(s.userAgent, t("unknownDevice"))}
                  {s.current && <span className="ml-2 rounded bg-primary/10 px-1.5 py-0.5 text-xs text-primary">{t("current")}</span>}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {s.ip ? `${s.ip} · ` : ""}
                  {t("lastSeen", { date: new Date(s.lastSeenAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) })}
                </p>
              </div>
              <Hint label={s.current ? t("revokeCurrentTip") : t("revokeTip")} align="end">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  aria-label={s.current ? t("revokeCurrentTip") : t("revokeTip")}
                  disabled={busyId === s.id}
                  onClick={() => void revoke(s)}
                >
                  {busyId === s.id ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <LogOut className="h-4 w-4" aria-hidden="true" />}
                </Button>
              </Hint>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
