"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { usePathname } from "@/i18n/routing";
import { Hint } from "@/components/ui/hint";
import { CinderOwl } from "./cinder-owl";
import { useCinder } from "./cinder-provider";
import { useCinderEnabled } from "./use-cinder-enabled";
import { isMacPlatform } from "./cinder-shortcut";

export const CINDER_BUTTON_ATTR = "data-cinder-button";

export function CinderButton() {
  const t = useTranslations("cinder");
  const enabled = useCinderEnabled();
  const { panelOpen, togglePanel, pendingCount } = useCinder();
  // Lu une seule fois ; l'info-bulle n'est rendue qu'au survol, donc sans écart d'hydratation.
  const [isMac] = useState(isMacPlatform);
  const pathname = usePathname();
  if (!enabled) return null;

  const onFullPage = pathname === "/ai" || pathname.startsWith("/ai/");
  const label = onFullPage ? t("buttonOnFullPage") : panelOpen ? t("buttonClose") : t("buttonOpen");

  const pending = pendingCount ?? 0;
  const hint = t("buttonHint", { label, shortcut: t(isMac ? "shortcutCmd" : "shortcutCtrl") });
  const ariaLabel = pending > 0 ? t("buttonPending", { count: pending }) : onFullPage ? t("buttonOpen") : label;

  // Le bouton reste focalisable (aria-disabled) : le Hint n'ajoute pas de second arrêt de tabulation.
  return (
    <Hint label={hint}>
      <button
        type="button"
        {...{ [CINDER_BUTTON_ATTR]: "" }}
        aria-label={ariaLabel}
        aria-pressed={panelOpen && !onFullPage}
        aria-disabled={onFullPage}
        onClick={() => {
          if (!onFullPage) togglePanel();
        }}
        className={`relative inline-flex size-7 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
          panelOpen ? "bg-sidebar-accent" : ""
        } ${onFullPage ? "opacity-50" : ""}`}
      >
        <CinderOwl size="menu" variant="head" />
        {pending > 0 ? (
          <span
            data-cinder-badge=""
            aria-hidden="true"
            className="absolute -right-1 -top-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-700 px-1 text-[10px] font-semibold leading-none text-white"
          >
            {pending > 9 ? "9+" : pending}
          </span>
        ) : null}
      </button>
    </Hint>
  );
}
