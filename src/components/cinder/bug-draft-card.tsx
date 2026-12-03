"use client";

import { useRef, useState } from "react";
import { Bug, Send, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Hint } from "@/components/ui/hint";
import { BugReportCard } from "./bug-report-card";

type Phase = "editing" | "sending" | "cancelled" | "sent";

const BTN =
  "inline-flex min-h-7 min-w-7 items-center justify-center gap-1.5 rounded-md border border-border px-2 text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50";

/**
 * Carte de validation du brouillon produit par l'outil report_bug. Rien n'est envoye
 * sans clic sur « Envoyer » : le POST authentifie cree l'issue. Figee apres envoi ou annulation.
 */
export function BugDraftCard({ title: initialTitle, description: initialDescription }: { title: string; description: string }) {
  const t = useTranslations("cinder");
  const [title, setTitle] = useState(initialTitle);
  const [description, setDescription] = useState(initialDescription);
  const [phase, setPhase] = useState<Phase>("editing");
  const [issue, setIssue] = useState<{ number: number; url: string } | null>(null);
  const inFlight = useRef(false);

  const sending = phase === "sending";
  const frozen = phase !== "editing";
  const valid = title.trim().length > 0 && title.length <= 200 && description.trim().length > 0 && description.length <= 5000;

  async function send() {
    if (inFlight.current) return;
    if (phase !== "editing" || !valid) return;
    inFlight.current = true;
    setPhase("sending");
    try {
      const res = await fetch("/api/help/report-bug", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: title.trim(), description: description.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; number?: number; url?: string };
      if (res.ok && data.ok === true && typeof data.number === "number" && typeof data.url === "string") {
        setIssue({ number: data.number, url: data.url });
        setPhase("sent");
        toast.success(t("bug.draft.success"), { position: "top-center" });
        return;
      }
      toast.error(t(res.status === 429 ? "bug.draft.rateLimited" : "bug.draft.failure"), { position: "top-center" });
    } catch {
      toast.error(t("bug.draft.failure"), { position: "top-center" });
    }
    inFlight.current = false;
    setPhase("editing");
  }

  function cancel() {
    if (phase !== "editing") return;
    setPhase("cancelled");
    toast(t("bug.draft.cancelled"), { position: "top-center" });
  }

  if (phase === "sent" && issue) return <BugReportCard number={issue.number} url={issue.url} />;

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3 text-sm" aria-busy={sending}>
      <div className="flex items-center gap-2 font-medium">
        <Bug className="size-4 text-primary" aria-hidden="true" />
        <span>{phase === "cancelled" ? t("bug.draft.cancelledTitle") : t("bug.draft.heading")}</span>
      </div>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        {t("bug.draft.title")}
        <input
          value={title}
          maxLength={200}
          disabled={frozen}
          onChange={(e) => setTitle(e.target.value)}
          aria-label={t("bug.draft.title")}
          className="rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        {t("bug.draft.description")}
        <textarea
          value={description}
          rows={5}
          maxLength={5000}
          disabled={frozen}
          onChange={(e) => setDescription(e.target.value)}
          aria-label={t("bug.draft.description")}
          className="rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        />
      </label>
      {!frozen && (
        <div className="flex justify-end gap-2">
          <Hint label={t("bug.draft.cancelHint")}>
            <button type="button" onClick={cancel} disabled={frozen} aria-label={t("bug.draft.cancel")} className={BTN}>
              <X className="size-3.5" aria-hidden="true" />
              {t("bug.draft.cancel")}
            </button>
          </Hint>
          <Hint label={valid ? t("bug.draft.sendHint") : t("bug.draft.invalidHint")}>
            <button type="button" onClick={send} disabled={!valid || frozen} aria-label={t("bug.draft.send")} className={`${BTN} bg-primary text-primary-foreground hover:bg-primary/90`}>
              <Send className="size-3.5" aria-hidden="true" />
              {t("bug.draft.send")}
            </button>
          </Hint>
        </div>
      )}
    </div>
  );
}
