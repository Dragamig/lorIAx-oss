export const dynamic = "force-dynamic";

import { Providers } from "@/components/providers";
import { FavoritesProvider } from "@/hooks/use-favorites";
import { ResponsiveLayout } from "@/components/layout/responsive-layout";
import { CommandPalette } from "@/components/sidebar/command-palette";
import { ChatPanel } from "@/components/chat/chat-panel";
import { TeamPanel } from "@/components/presence/team-panel";
import { db } from "@/lib/db";
import { systemSettings, organizations, organizationMembers } from "@/lib/db/schema";
import { eq, and, count } from "drizzle-orm";
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { OrganizationProvider } from "@/lib/org/organization-context";
import { getSessionUser } from "@/lib/auth/get-user";
import { redirectToLoginIfNoSession } from "@/lib/auth/require-session-page";
import { hasGlobalRole } from "@/lib/auth/rbac";
import { getHooks } from "@/lib/modules/hooks";
import { getProgress } from "@/lib/onboarding/progress";
import { shouldRedirectToSetup } from "@/lib/setup/redirect-rule";
import type { SessionUser } from "@/types";
import { CinderProvider } from "@/components/cinder/cinder-provider";
import { TourProvider } from "@/components/onboarding/tour-context";

async function checkSetupCompleted(user: SessionUser | null) {
  // Seul un super administrateur est redirigé (parité 1.21.1) : y envoyer les
  // autres les enfermerait sur l'écran du jeton d'amorçage.
  if (!user || !hasGlobalRole(user.globalRole, "super_admin")) return;

  const [row] = await db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, "setup_completed"))
    .limit(1);

  const cookieStore = await cookies();
  if (
    shouldRedirectToSetup({
      user,
      completed: row?.value === true,
      // Si l'utilisateur a cliqué « Plus tard », ne pas reproposer pendant la session
      skipped: Boolean(cookieStore.get("setup_skipped")),
    })
  ) {
    redirect("/setup");
  }
}

export default async function AppLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  await redirectToLoginIfNoSession(locale);
  const currentUser = await getSessionUser();
  await checkSetupCompleted(currentUser);
  const licenseData = await getHooks().getLicenseForClient();

  const h = await headers();
  const orgSlug = h.get("x-org-slug") ?? "default";

  const [org] = currentUser
    ? await db.select().from(organizations).where(eq(organizations.slug, orgSlug)).limit(1)
    : [];

  // Si le slug provient du sous-domaine (non-default) et que l'org est introuvable, rediriger
  if (orgSlug !== "default" && !org) {
    redirect(`/org-not-found?slug=${encodeURIComponent(orgSlug)}`);
  }

  let orgRole = null;
  if (org && currentUser && !hasGlobalRole(currentUser.globalRole, "super_admin")) {
    const [m] = await db
      .select({ role: organizationMembers.role })
      .from(organizationMembers)
      .where(and(eq(organizationMembers.organizationId, org.id), eq(organizationMembers.userId, currentUser.id)))
      .limit(1);
    orgRole = m?.role ?? null;
  }

  let orgMemberCount = 0;
  if (org) {
    const [c] = await db
      .select({ value: count() })
      .from(organizationMembers)
      .where(eq(organizationMembers.organizationId, org.id));
    orgMemberCount = c?.value ?? 0;
  }

  // Onboarding : auto-démarrage du tour à la 1re connexion
  const onboardingProgress = currentUser
    ? await getProgress(currentUser.id)
    : null;
  const autoStartTour = Boolean(
    currentUser &&
      !onboardingProgress?.startedAt &&
      !onboardingProgress?.dismissedAt,
  );

  const orgValue = {
    org: org
      ? { id: org.id, slug: org.slug, name: org.name, plan: org.plan, maxUsers: org.maxUsers, maxSpaces: org.maxSpaces, memberCount: orgMemberCount }
      : null,
    role: orgRole as "owner" | "admin" | "member" | null,
    isSuperAdmin: currentUser ? hasGlobalRole(currentUser.globalRole, "super_admin") : false,
  };

  return (
    <OrganizationProvider value={orgValue}>
      <Providers licenseData={licenseData}>
        <FavoritesProvider>
          <TourProvider autoStart={autoStartTour}>
            <CinderProvider>
              <ResponsiveLayout>{children}</ResponsiveLayout>
              <CommandPalette />
              <ChatPanel />
              <TeamPanel />
            </CinderProvider>
          </TourProvider>
        </FavoritesProvider>
      </Providers>
    </OrganizationProvider>
  );
}
