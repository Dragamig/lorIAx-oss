"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { LogOut, RefreshCw, UserMinus, X } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import { useRouter } from "@/i18n/routing";
import { DESTRUCTIVE_TEXT_AA } from "@/lib/ui/destructive-aa";

type Impact = { status: "loading" } | { status: "error" } | { status: "ok"; count: number };

type DialogProps = {
  open: boolean;
  onClose(): void;
  /** "self" : l'utilisateur quitte ; "admin" : un administrateur retire `name`. */
  variant: "self" | "admin";
  name?: string;
  impactUrl: string;
  deleteUrl: string;
  deleteBody?: unknown;
  onSuccess(deletedConversations: number): void;
};

/**
 * Panneau de l'application qui annonce le nombre de conversations Cinder effacées
 * avec le départ d'un membre, puis exécute le départ. Nombre seul, jamais de titre.
 */
export function CinderImpactDialog({ open, onClose, variant, name = "", impactUrl, deleteUrl, deleteBody, onSuccess }: DialogProps) {
  const t = useTranslations("cinder.leave");
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [impact, setImpact] = useState<Impact>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<"last_owner" | "not_removed" | "generic" | null>(null);
  const [lastName, setLastName] = useState(name);
  if (open && name !== lastName) setLastName(name);

  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    setImpact({ status: "loading" });
    setFailure(null);
    fetch(impactUrl, { signal: ctrl.signal })
      .then(async (res) => {
        const body = res.ok ? ((await res.json()) as { count?: unknown }) : null;
        if (ctrl.signal.aborted) return;
        setImpact(body && typeof body.count === "number" ? { status: "ok", count: body.count } : { status: "error" });
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setImpact({ status: "error" });
      });
    return () => ctrl.abort();
  }, [open, impactUrl, attempt]);

  const confirm = useCallback(async () => {
    setBusy(true);
    setFailure(null);
    try {
      const res = await fetch(deleteUrl, {
        method: "DELETE",
        ...(deleteBody !== undefined
          ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(deleteBody) }
          : {}),
      });
      if (res.ok) {
        const body = (await res.json().catch(() => ({}))) as { deletedConversations?: unknown };
        const deleted = typeof body.deletedConversations === "number" ? body.deletedConversations : 0;
        toast.success(
          variant === "self"
            ? t("left", { count: deleted })
            : deleted > 0
              ? t("removedWithCount", { name: lastName, conversations: t("removedCount", { count: deleted }) })
              : t("removed", { name: lastName }),
        );
        onSuccess(deleted);
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { code?: string };
      setFailure(res.status === 409 && body.code === "last_owner" ? "last_owner" : res.status === 404 ? "not_removed" : "generic");
    } catch {
      setFailure("generic");
    } finally {
      setBusy(false);
    }
  }, [deleteUrl, deleteBody, onSuccess, t, variant, lastName]);

  const count = impact.status === "ok" ? impact.count : null;
  const confirmLabel =
    count === 0 ? t(variant === "self" ? "confirmLeave" : "confirmRemove") : t(variant === "self" ? "confirmDelete" : "confirmRemoveDelete");
  const disabledReason = impact.status === "loading" ? t("loading") : busy ? t("pending") : null;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent showCloseButton={false} initialFocus={cancelRef}>
        <DialogHeader>
          <DialogTitle>{variant === "self" ? t("title") : t("removeTitle", { name: lastName })}</DialogTitle>
          <DialogDescription render={<div />}>
            {impact.status === "loading" && <span role="status">{t("loading")}</span>}
            {impact.status === "ok" && (
              <span>{t(variant === "self" ? "impact" : "impactAdmin", { count: impact.count })}</span>
            )}
            {impact.status === "error" && (
              <span className="flex flex-wrap items-center gap-2" role="alert">
                {t("countError")}
                <Hint label={t("retryHint")}>
                  <Button type="button" size="sm" variant="outline" aria-label={t("retryHint")} onClick={() => setAttempt((a) => a + 1)}>
                    <RefreshCw aria-hidden="true" />
                    {t("retry")}
                  </Button>
                </Hint>
              </span>
            )}
          </DialogDescription>
        </DialogHeader>
        {failure && (
          <p role="alert" className={`text-sm ${DESTRUCTIVE_TEXT_AA}`}>
            {failure === "last_owner" ? t("lastOwner") : failure === "not_removed" ? t("notRemoved") : t("failed")}
          </p>
        )}
        <DialogFooter showCloseButton={false}>
          <Hint label={t("cancel")}>
            <Button ref={cancelRef} type="button" variant="outline" aria-label={t("cancel")} disabled={busy} onClick={onClose}>
              <X aria-hidden="true" />
              {t("cancel")}
            </Button>
          </Hint>
          <Hint label={disabledReason ?? confirmLabel} disabled={disabledReason !== null}>
            <Button
              type="button"
              variant="destructive"
              className={DESTRUCTIVE_TEXT_AA}
              aria-label={confirmLabel}
              disabled={disabledReason !== null}
              onClick={confirm}
            >
              {variant === "self" ? <LogOut aria-hidden="true" /> : <UserMinus aria-hidden="true" />}
              {confirmLabel}
            </Button>
          </Hint>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Section « Mon appartenance » de /organisation. */
export function LeaveOrganizationSection({ slug }: { slug: string }) {
  const t = useTranslations("cinder.leave");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const base = `/api/org/${encodeURIComponent(slug)}/members/me`;
  return (
    <section aria-labelledby="leave-org-heading" className="space-y-3 rounded-lg border border-border p-4">
      <h3 id="leave-org-heading" className="font-semibold">
        {t("sectionTitle")}
      </h3>
      <Hint label={t("button")}>
        <Button type="button" variant="outline" aria-label={t("button")} onClick={() => setOpen(true)}>
          <LogOut aria-hidden="true" />
          {t("button")}
        </Button>
      </Hint>
      <CinderImpactDialog
        open={open}
        variant="self"
        impactUrl={`${base}/cinder-impact`}
        deleteUrl={base}
        onClose={() => setOpen(false)}
        onSuccess={() => {
          setOpen(false);
          router.replace("/");
        }}
      />
    </section>
  );
}
