"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

type Raw = Record<string, unknown>;

export interface AiSettingsSliceOptions<S> {
  /** Extrait la part de la page depuis la réponse brute de GET. */
  select: (raw: Raw) => S;
  /** Corps du PUT : uniquement les clés que la page possède. */
  toPayload: (value: S, ctx: { isInstanceAdmin: boolean }) => Raw;
}

export interface AiSettingsSlice<S> {
  status: "loading" | "ready" | "error";
  raw: Raw | null;
  value: S | null;
  setValue: (next: S | ((prev: S) => S)) => void;
  isDirty: boolean;
  saving: boolean;
  /** `silent` : n'annonce pas le succès (l'appelant en émet un seul pour un enregistrement combiné). */
  save: (opts?: { silent?: boolean }) => Promise<boolean>;
  /** Dernière valeur enregistrée (référence de comparaison), `null` tant que rien n'est lu. */
  saved: S | null;
  /** Réécrit une valeur précédente (annulation d'un enregistrement combiné). Lève en cas d'échec. */
  revert: (previous: S) => Promise<void>;
  discard: () => void;
  reload: () => void;
  isInstanceAdmin: boolean;
}

const SETTINGS_URL = "/api/admin/ai/settings";

async function putPayload(payload: Raw): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const res = await fetch(SETTINGS_URL, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, data };
}

/**
 * Lecture et écriture partielle d'une tranche des réglages IA. Une lecture en
 * échec ne retombe jamais sur des valeurs par défaut : `value` reste `null`,
 * `save` n'émet rien et aucun succès n'est annoncé.
 */
export function useAiSettingsSlice<S>(opts: AiSettingsSliceOptions<S>): AiSettingsSlice<S> {
  const t = useTranslations("admin.ai.pages");
  const { data: session } = useSession();
  const isInstanceAdmin =
    (session?.user as { globalRole?: string } | undefined)?.globalRole === "super_admin";

  const optsRef = useRef(opts);
  optsRef.current = opts;

  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [raw, setRaw] = useState<Raw | null>(null);
  const [value, setValueState] = useState<S | null>(null);
  const [saved, setSaved] = useState<S | null>(null);
  const [saving, setSaving] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    (async () => {
      try {
        const res = await fetch(SETTINGS_URL);
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as Raw;
        if (cancelled) return;
        const selected = optsRef.current.select(data);
        setRaw(data);
        setValueState(selected);
        setSaved(selected);
        setStatus("ready");
      } catch {
        if (cancelled) return;
        setRaw(null);
        setValueState(null);
        setSaved(null);
        setStatus("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [nonce]);

  const setValue = useCallback((next: S | ((prev: S) => S)) => {
    setValueState((prev) => {
      if (prev === null) return prev;
      return typeof next === "function" ? (next as (p: S) => S)(prev) : next;
    });
  }, []);

  const isDirty =
    status === "ready" && value !== null && saved !== null && JSON.stringify(value) !== JSON.stringify(saved);

  const discard = useCallback(() => setValueState(saved), [saved]);
  const reload = useCallback(() => setNonce((n) => n + 1), []);

  const revert = useCallback(
    async (previous: S): Promise<void> => {
      const { ok } = await putPayload(optsRef.current.toPayload(previous, { isInstanceAdmin }));
      if (!ok) throw new Error("revert");
      setSaved(previous);
      setValueState(previous);
    },
    [isInstanceAdmin],
  );

  const save = useCallback(async (opts?: { silent?: boolean }): Promise<boolean> => {
    if (status !== "ready" || value === null || saved === null) return false;
    const ctx = { isInstanceAdmin };
    const previousPayload = optsRef.current.toPayload(saved, ctx);
    const previous = saved;
    setSaving(true);
    try {
      const { ok, data } = await putPayload(optsRef.current.toPayload(value, ctx));
      if (!ok) {
        toast.error(typeof data.error === "string" && data.error ? data.error : t("saveError"));
        return false;
      }
      if (Array.isArray(data.ignored) && data.ignored.length > 0) {
        toast.warning(typeof data.message === "string" && data.message ? data.message : t("ignoredFallback"));
        return false;
      }
      setSaved(value);
      if (opts?.silent) return true;
      toast.success(t("saved"), {
        action: {
          label: t("savedUndo"),
          onClick: async () => {
            try {
              const undo = await putPayload(previousPayload);
              if (!undo.ok) throw new Error("undo");
              setSaved(previous);
              setValueState(previous);
              toast.success(t("undone"));
            } catch {
              toast.error(t("saveError"));
            }
          },
        },
      });
      return true;
    } catch {
      toast.error(t("saveError"));
      return false;
    } finally {
      setSaving(false);
    }
  }, [status, value, saved, isInstanceAdmin, t]);

  return { status, raw, value, setValue, isDirty, saving, save, saved, revert, discard, reload, isInstanceAdmin };
}
