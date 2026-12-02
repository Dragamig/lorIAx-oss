import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/get-user";
import { canCrossOrgBoundary, INSTANCE_ADMIN_ONLY_MESSAGE } from "@/lib/auth/rbac";
import { getEmailConfig, verifyResend } from "@/lib/email/provider";
import { Resend } from "resend";
import {
  safeErrorResponse,
  classifyMailError,
  MAIL_ERROR_LABELS,
} from "@/lib/api/safe-error";

/**
 * AZ-08, porte dérobée par l'exercice de la configuration.
 *
 * Même raisonnement que /api/admin/settings/smtp-test : la clé `email` porte
 * ici la clé d'API Resend de l'instance. La route la faisait valider par
 * Resend puis envoyait un courriel avec, sans jamais que l'appelant ait le
 * droit de la lire. Réservée à l'administration d'instance.
 *
 * Les paramètres viennent de la base (`getEmailConfig`), aucun corps n'est
 * lu : pas d'identifiant fourni par l'appelant, et il ne faut pas en
 * accepter.
 */
export async function POST() {
  const user = await getSessionUser();
  if (!user || !canCrossOrgBoundary(user.globalRole)) {
    return NextResponse.json(
      { error: INSTANCE_ADMIN_ONLY_MESSAGE },
      { status: 403 }
    );
  }

  try {
    const config = await getEmailConfig();

    if (!config.emailEnabled || !config.resendApiKey) {
      return NextResponse.json(
        { error: "Resend non configuré. Activez l'envoi d'emails et renseignez la clé API." },
        { status: 400 }
      );
    }

    // Verify API key
    await verifyResend(config);

    // Send test email
    const resend = new Resend(config.resendApiKey);
    const from = config.resendFrom || `LorIAx <noreply@loriax.local>`;

    const { error } = await resend.emails.send({
      from,
      to: user.email,
      subject: "LorIAx — Test Resend",
      text: "La connexion Resend fonctionne correctement.",
      html: `<p>La connexion Resend fonctionne correctement.</p><p style="color:#888;font-size:12px;">Email de test envoyé depuis l'administration LorIAx.</p>`,
    });

    if (error) {
      throw new Error(error.message);
    }

    return NextResponse.json({
      message: `Email de test envoyé à ${user.email}`,
    });
  } catch (err) {
    const code = classifyMailError(err);
    return safeErrorResponse(err, {
      context: "resend-test",
      message: `Échec Resend : ${MAIL_ERROR_LABELS[code]}`,
      extra: { code },
    });
  }
}
