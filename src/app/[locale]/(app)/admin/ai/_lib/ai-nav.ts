import {
  Bell,
  BarChart3,
  Bot,
  Cpu,
  FlaskConical,
  Gauge,
  Layers,
  Lock,
  MessageSquare,
  ScrollText,
  Search,
  Server,
} from "lucide-react";
import type { SubNavGroup } from "@/components/admin/admin-subnav";

/** Les quatre groupes du menu IA. `t` lit `admin.subnav.ai`. */
export function buildAiNav(t: (key: string) => string, isSuperAdmin = false): SubNavGroup[] {
  return [
    {
      label: t("groups.monitoring"),
      items: [
        { id: "dashboard", label: t("items.dashboard"), icon: BarChart3, href: "/admin/ai", exact: true },
        // Journaux IA de toute l'instance (aucune colonne d'organisation, contenu
        // des réponses) : réservés au super_admin.
        ...(isSuperAdmin
          ? [{ id: "history", label: t("items.history"), icon: ScrollText, href: "/admin/ai/logs" }]
          : []),
      ],
    },
    {
      label: t("groups.models"),
      items: [
        { id: "providers", label: t("items.providers"), icon: Server, href: "/admin/ai/providers" },
        { id: "usage", label: t("items.usage"), icon: Layers, href: "/admin/ai/usage" },
        { id: "search", label: t("items.search"), icon: Search, href: "/admin/ai/search" },
        // Infrastructure d'instance : réservée au super_admin.
        ...(isSuperAdmin
          ? [{ id: "selfHosted", label: t("items.selfHosted"), icon: Cpu, href: "/admin/ai/self-hosted" }]
          : []),
      ],
    },
    {
      label: t("groups.assistants"),
      items: [
        { id: "cinder", label: t("items.cinder"), icon: Bot, href: "/admin/ai/cinder" },
        { id: "prompts", label: t("items.prompts"), icon: MessageSquare, href: "/admin/ai/prompts" },
        { id: "playground", label: t("items.playground"), icon: FlaskConical, href: "/admin/ai/playground" },
      ],
    },
    {
      label: t("groups.governance"),
      items: [
        { id: "access", label: t("items.access"), icon: Lock, href: "/admin/ai/access" },
        // Quotas d'instance : réservés au super_admin.
        ...(isSuperAdmin
          ? [{ id: "quotas", label: t("items.quotas"), icon: Gauge, href: "/admin/ai/quotas" }]
          : []),
        { id: "alerts", label: t("items.alerts"), icon: Bell, href: "/admin/ai/alerts" },
      ],
    },
  ];
}
