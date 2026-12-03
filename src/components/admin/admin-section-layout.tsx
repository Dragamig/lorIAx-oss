"use client";

import { createContext, useContext, useId, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Menu, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import { AdminSubNav, type AdminSubNavProps } from "./admin-subnav";

export type AdminSectionLayoutProps = AdminSubNavProps & {
  children: ReactNode;
  /** Largeur de la barre en px (défaut 224). */
  width?: number;
  /** Niveau 2 dans le layout d'administration : défilement et marge restent ceux du parent. */
  nested?: boolean;
  /** Libellé du bouton de repli en petit écran (défaut `admin.subnav.menu`). */
  menuLabel?: string;
  /** Texte visible du bouton de repli en petit écran (défaut : `title`). */
  currentLabel?: string;
};

/** Rangée mobile du niveau 1 : le niveau 2 y dépose son bouton pour n'avoir qu'une rangée. */
const MobileRowSlot = createContext<HTMLElement | null>(null);

export function AdminSectionLayout({
  children,
  width = 248,
  nested = false,
  menuLabel,
  currentLabel,
  ...nav
}: AdminSectionLayoutProps) {
  const t = useTranslations("admin.subnav");
  const [open, setOpen] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const parentSlot = useContext(MobileRowSlot);
  const panelId = useId();
  const label = menuLabel ?? t("menu");
  const visibleLabel = currentLabel ?? nav.title;
  const ToggleIcon = open ? X : Menu;
  const toggleName = `${label} : ${visibleLabel}`;
  const toggle = (
    <Hint label={toggleName}>
      <button
        type="button"
        aria-label={toggleName}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-8 min-w-0 max-w-full items-center gap-2 rounded-md border border-border px-2.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ToggleIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="truncate">{visibleLabel}</span>
      </button>
    </Hint>
  );
  // En niveau 2, le <main> du shell existe déjà : pas de second repère principal.
  const Content = nested ? "div" : "main";

  const body = (
    <div
      className={cn("flex min-h-0 flex-1 flex-col md:flex-row", nested ? "" : "h-full")}
      style={{ "--subnav-w": `${width}px` } as CSSProperties}
    >
      {nested ? (
        parentSlot ? (
          createPortal(toggle, parentSlot)
        ) : (
          <div className="relative z-30 pt-3 md:hidden">{toggle}</div>
        )
      ) : (
        <div className="relative z-30 flex flex-nowrap items-center gap-2 px-6 pt-3 md:hidden [&_.relative.inline-flex]:min-w-0 [&_.relative.inline-flex]:shrink">
          {toggle}
          <div ref={setSlot} className="contents" />
        </div>
      )}
      <div
        className={cn(
          "shrink-0 border-border bg-muted/40 p-3 md:block md:w-[var(--subnav-w)] md:border-r",
          open ? "block" : "hidden",
          nested && "md:sticky md:top-0 md:self-start"
        )}
        id={panelId}
        onClick={(e) => {
          // Sous md, le panneau se referme après le choix d'une entrée (lien ou bouton).
          if ((e.target as HTMLElement).closest("a, button")) setOpen(false);
        }}
      >
        <AdminSubNav {...nav} />
      </div>
      <Content
        className={cn(
          "min-w-0 flex-1",
          nested ? "md:pl-6" : "overflow-y-auto p-6"
        )}
      >
        {children}
      </Content>
    </div>
  );

  return nested ? body : <MobileRowSlot.Provider value={slot}>{body}</MobileRowSlot.Provider>;
}
