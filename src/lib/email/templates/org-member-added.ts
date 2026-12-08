import { wrapInLayout, escapeHtml, safeUrl } from "./base-layout";

interface OrgMemberAddedTemplateParams {
  loginUrl: string;
  orgName: string;
  inviterName: string;
}

/** Notification envoyée à un compte déjà existant ajouté à une organisation. */
export function orgMemberAddedEmail(params: OrgMemberAddedTemplateParams) {
  const html = wrapInLayout(`
    <h2 style="margin:0 0 16px;font-size:18px;font-weight:600;color:#18181b;">
      Vous avez été ajouté à ${escapeHtml(params.orgName)}
    </h2>
    <p style="margin:0 0 24px;font-size:14px;color:#3f3f46;line-height:1.6;">
      ${escapeHtml(params.inviterName)} vous a invité à rejoindre l'organisation <strong>${escapeHtml(params.orgName)}</strong> sur LorIAx.
      Connectez-vous avec votre compte habituel pour y accéder.
    </p>
    <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 24px;">
      <tr>
        <td style="background-color:#18181b;border-radius:8px;padding:12px 24px;">
          <a href="${safeUrl(params.loginUrl)}" style="color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;">
            Ouvrir LorIAx
          </a>
        </td>
      </tr>
    </table>
    <p style="margin:0;font-size:13px;color:#71717a;line-height:1.5;">
      Si vous n'attendiez pas cette invitation, vous pouvez ignorer cet email.
    </p>
  `);

  const text = `Bonjour,

${params.inviterName} vous a invité à rejoindre l'organisation ${params.orgName} sur LorIAx.
Connectez-vous avec votre compte habituel : ${params.loginUrl}

Si vous n'attendiez pas cette invitation, ignorez cet email.`;

  return {
    subject: `LorIAx — Vous avez été ajouté à ${params.orgName}`,
    html,
    text,
  };
}
