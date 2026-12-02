import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/get-user";
import { canAccessAdminArea } from "@/lib/auth/rbac";
import { AdminShell } from "@/components/admin/admin-shell";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  if (!canAccessAdminArea(user.globalRole, user.capabilities)) redirect("/");

  return <AdminShell userRole={user.globalRole} userCapabilities={user.capabilities}>{children}</AdminShell>;
}
