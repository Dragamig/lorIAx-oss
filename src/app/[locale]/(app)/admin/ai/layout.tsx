"use client";

import { Bot } from "lucide-react";
import { useSession } from "next-auth/react";
import { useTranslations } from "next-intl";
import { AdminSectionLayout } from "@/components/admin/admin-section-layout";
import { buildAiNav } from "./_lib/ai-nav";

export default function AdminAILayout({ children }: { children: React.ReactNode }) {
  const t = useTranslations("admin.subnav");
  const tAi = useTranslations("admin.subnav.ai");
  const { data: session } = useSession();
  const isSuperAdmin = (session?.user as { globalRole?: string } | undefined)?.globalRole === "super_admin";

  return (
    <AdminSectionLayout
      nested
      title={tAi("title")}
      icon={Bot}
      ariaLabel={tAi("ariaLabel")}
      backLabel={t("back")}
      groups={buildAiNav((k) => tAi(k), isSuperAdmin)}
    >
      {children}
    </AdminSectionLayout>
  );
}
