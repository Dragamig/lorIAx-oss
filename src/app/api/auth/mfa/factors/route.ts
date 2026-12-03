import { NextResponse } from "next/server";
import { countUnusedBackupCodes, hasLocalPassword, listFactors } from "@/lib/auth/mfa/service";
import { isMfaRequiredRole } from "@/lib/auth/mfa/policy";
import { safeErrorResponse } from "@/lib/api/safe-error";
import { requireMfaUser } from "../guard";

/** Facteurs actifs du compte courant, sans aucun secret. */
export async function GET() {
  const user = await requireMfaUser();
  if (user instanceof NextResponse) return user;
  try {
    const [factors, backupCodesRemaining, localPassword] = await Promise.all([
      listFactors(user.id),
      countUnusedBackupCodes(user.id),
      hasLocalPassword(user.id),
    ]);
    return NextResponse.json({
      factors,
      backupCodesRemaining,
      hasLocalPassword: localPassword,
      required: isMfaRequiredRole(user.globalRole),
    });
  } catch (err) {
    return safeErrorResponse(err, { context: "mfa/factors" });
  }
}
