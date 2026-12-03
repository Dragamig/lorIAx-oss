"use client";

import { Mail, FileText, History } from "lucide-react";
import { useTranslations } from "next-intl";
import { AdminSectionLayout } from "@/components/admin/admin-section-layout";

export default function AdminEmailsLayout({ children }: { children: React.ReactNode }) {
  const t = useTranslations("admin.subnav");
  const tm = useTranslations("admin.subnav.emails");

  return (
    <AdminSectionLayout
      nested
      title={tm("title")}
      icon={Mail}
      ariaLabel={tm("ariaLabel")}
      backLabel={t("back")}
      groups={[
        {
          items: [
            { id: "config", label: tm("items.config"), icon: Mail, href: "/admin/emails", exact: true },
            { id: "templates", label: tm("items.templates"), icon: FileText, href: "/admin/emails/templates" },
            { id: "logs", label: tm("items.logs"), icon: History, href: "/admin/emails/logs" },
          ],
        },
      ]}
    >
      {children}
    </AdminSectionLayout>
  );
}
