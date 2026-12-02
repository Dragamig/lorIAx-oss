"use client";

import type { ReactNode } from "react";
import { Shield } from "lucide-react";
import { useTranslations } from "next-intl";
import { usePathname } from "@/i18n/routing";
import { AdminSectionLayout } from "./admin-section-layout";
import { resolveActiveTabHref, useVisibleAdminTabs } from "./admin-tabs";

/** Clé `admin.subnav.sections.*` de chaque section du noyau. */
const SECTION_KEYS: Record<string, string> = {
  "/admin/users": "users",
  "/admin/teams": "teams",
  "/admin/templates": "templates",
  "/admin/labels": "labels",
  "/admin/editor": "editor",
  "/admin/modules": "modules",
  "/admin/meeting-rooms": "meetingRooms",
  "/admin/system": "system",
};

export type AdminShellProps = {
  userRole: string;
  userCapabilities: string[];
  children: ReactNode;
};

/** Niveau 1 de la navigation d'administration : une colonne verticale de sections. */
export function AdminShell({ userRole, userCapabilities, children }: AdminShellProps) {
  const t = useTranslations("admin.subnav.admin");
  const ts = useTranslations("admin.subnav.sections");
  const pathname = usePathname();
  const tabs = useVisibleAdminTabs(userRole, userCapabilities);
  const activeHref = resolveActiveTabHref(
    pathname,
    tabs.map((tab) => tab.href)
  );

  const items = tabs.map((tab) => {
    const key = SECTION_KEYS[tab.href];
    return {
      id: tab.href,
      label: key ? ts(key) : tab.label,
      icon: tab.icon,
      href: tab.href,
    };
  });

  return (
    <AdminSectionLayout
      width={216}
      title={t("title")}
      icon={Shield}
      ariaLabel={t("ariaLabel")}
      menuLabel={t("menu")}
      currentLabel={items.find((i) => i.id === activeHref)?.label}
      activeId={activeHref}
      groups={[{ items }]}
    >
      {children}
    </AdminSectionLayout>
  );
}
