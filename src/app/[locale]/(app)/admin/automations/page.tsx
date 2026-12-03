import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/get-user";
import { hasGlobalRole } from "@/lib/auth/rbac";
import { AutomationsAdminClient } from "./automations-admin-client";

export const dynamic = "force-dynamic";

export default async function AdminAutomationsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!hasGlobalRole(user.globalRole, "admin")) redirect("/admin");

  return (
    <div className="h-full pb-24">
      <AutomationsAdminClient />
    </div>
  );
}
