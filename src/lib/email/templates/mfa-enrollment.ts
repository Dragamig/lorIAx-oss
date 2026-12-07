import { wrapInLayout, escapeHtml } from "./base-layout";

export function mfaEnrollmentCodeEmail(params: { userName: string; code: string; expiresInMinutes: number }) {
  const name = escapeHtml(params.userName);
  const html = wrapInLayout(`
    <h2 style="margin:0 0 16px;font-size:18px;font-weight:600;color:#18181b;">
      Code de confirmation LorIAx
    </h2>
    <p style="margin:0 0 16px;font-size:14px;color:#3f3f46;line-height:1.6;">
      Bonjour ${name}, saisissez ce code pour activer votre premier facteur de connexion.
    </p>
    <p style="margin:0 0 24px;font-size:28px;font-weight:700;letter-spacing:6px;color:#18181b;">${escapeHtml(params.code)}</p>
    <p style="margin:0;font-size:13px;color:#71717a;line-height:1.5;">
      Ce code expire dans ${params.expiresInMinutes} minutes. Si vous n'êtes pas à l'origine de cette demande, changez votre mot de passe sans attendre.
    </p>
  `);
  const text = `Bonjour ${params.userName},

Code de confirmation pour activer votre premier facteur de connexion LorIAx : ${params.code}

Il expire dans ${params.expiresInMinutes} minutes. Si vous n'êtes pas à l'origine de cette demande, changez votre mot de passe sans attendre.`;
  return { subject: "Votre code de confirmation LorIAx", html, text };
}

export function mfaFactorAddedEmail(params: { userName: string; factorType: "totp" | "passkey" }) {
  const name = escapeHtml(params.userName);
  const label = params.factorType === "passkey" ? "une clé d'accès" : "une application d'authentification";
  const html = wrapInLayout(`
    <h2 style="margin:0 0 16px;font-size:18px;font-weight:600;color:#18181b;">
      Nouveau facteur de connexion
    </h2>
    <p style="margin:0 0 16px;font-size:14px;color:#3f3f46;line-height:1.6;">
      Bonjour ${name}, ${label} vient d'être ajoutée à votre compte LorIAx.
    </p>
    <p style="margin:0;font-size:13px;color:#71717a;line-height:1.5;">
      Si ce n'est pas vous, changez votre mot de passe immédiatement et prévenez un administrateur.
    </p>
  `);
  const text = `Bonjour ${params.userName},

${label.charAt(0).toUpperCase() + label.slice(1)} vient d'être ajoutée à votre compte LorIAx.

Si ce n'est pas vous, changez votre mot de passe immédiatement et prévenez un administrateur.`;
  return { subject: "Nouveau facteur de connexion sur votre compte LorIAx", html, text };
}

export function mfaResetByAdminEmail(params: { userName: string }) {
  const name = escapeHtml(params.userName);
  const html = wrapInLayout(`
    <h2 style="margin:0 0 16px;font-size:18px;font-weight:600;color:#18181b;">
      Authentification multifacteur réinitialisée
    </h2>
    <p style="margin:0 0 16px;font-size:14px;color:#3f3f46;line-height:1.6;">
      Bonjour ${name}, un administrateur vient de réinitialiser les facteurs de connexion de votre compte LorIAx. Vos sessions ont été fermées.
    </p>
    <p style="margin:0;font-size:13px;color:#71717a;line-height:1.5;">
      Si vous n'avez pas demandé cette opération, changez votre mot de passe immédiatement et prévenez un administrateur.
    </p>
  `);
  const text = `Bonjour ${params.userName},

Un administrateur vient de réinitialiser les facteurs de connexion de votre compte LorIAx. Vos sessions ont été fermées.

Si vous n'avez pas demandé cette opération, changez votre mot de passe immédiatement et prévenez un administrateur.`;
  return { subject: "Vos facteurs de connexion LorIAx ont été réinitialisés", html, text };
}
