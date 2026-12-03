import { describe, it, expect } from "vitest";
import { accountCreatedEmail } from "./account-created";
import { chatDigestEmailHtml } from "./chat-digest";
import { emailVerificationEmail } from "./email-verification";
import { invitationEmail } from "./invitation";
import { notificationEmail } from "./notification";
import { orgInvitationEmail } from "./org-invitation";
import { passwordResetEmail } from "./password-reset";
import { escapeHtml, safeUrl, textToHtml } from "./base-layout";

const X = "<img src=x onerror=1>";
const BAD_URL = 'javascript:alert(1)"><img src=x onerror=1>';
const QUOTE_URL = 'https://a.fr/?q="onmouseover="alert(1)';

function expectSafe(html: string) {
  expect(html).not.toContain("<img");
  expect(html).not.toContain('"onmouseover="');
  expect(html).not.toContain("javascript:");
  expect(html).toContain("&lt;img");
}

describe("helpers", () => {
  it("escapeHtml échappe les cinq caractères", () => {
    expect(escapeHtml(`<>&"'`)).toBe("&lt;&gt;&amp;&quot;&#39;");
  });
  it("safeUrl refuse les schémas non http(s) et échappe les guillemets", () => {
    expect(safeUrl("javascript:alert(1)")).toBe("#");
    expect(safeUrl("data:text/html,x")).toBe("#");
    expect(safeUrl("https://a.fr/x?a=1&b=2")).toBe("https://a.fr/x?a=1&amp;b=2");
    expect(safeUrl(QUOTE_URL)).not.toContain('"');
  });
  it("textToHtml échappe chaque ligne", () => {
    expect(textToHtml(`a\n${X}`)).toBe("<p>a</p><p>&lt;img src=x onerror=1&gt;</p>");
  });
});

describe("gabarits : valeurs hostiles", () => {
  it("account-created", () => {
    const r = accountCreatedEmail({ name: X, email: X, password: X, loginUrl: BAD_URL });
    expectSafe(r.html);
  });
  it("chat-digest", () => {
    const html = chatDigestEmailHtml({
      recipientName: X,
      appUrl: BAD_URL,
      channels: [{ name: X, unreadCount: 1, lastMessage: X, lastAuthor: X }],
    });
    expectSafe(html);
  });
  it("email-verification sans double échappement", () => {
    const r = emailVerificationEmail({ userName: "A&B", verifyUrl: "https://a.fr/?a=1&b=2", expiresInHours: 1 });
    expect(r.html).toContain("A&amp;B");
    expect(r.html).not.toContain("&amp;amp;");
    expectSafe(emailVerificationEmail({ userName: X, verifyUrl: BAD_URL, expiresInHours: 1 }).html);
  });
  it("invitation", () => {
    expectSafe(invitationEmail({ inviterName: X, spaceName: X, acceptUrl: BAD_URL }).html);
  });
  it("notification", () => {
    const r = notificationEmail({
      userName: X, actorName: X, type: "comment", documentTitle: X, documentUrl: QUOTE_URL, message: X,
    });
    expectSafe(r.html);
  });
  it("org-invitation", () => {
    expectSafe(orgInvitationEmail({ inviteUrl: BAD_URL, orgName: X, inviterName: X }).html);
  });
  it("password-reset", () => {
    expectSafe(passwordResetEmail({ userName: X, resetUrl: BAD_URL, expiresInMinutes: 5 }).html);
  });
});
