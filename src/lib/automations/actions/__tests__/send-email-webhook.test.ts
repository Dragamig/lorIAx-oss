import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  userRows: [] as unknown[],
  memberRows: [] as unknown[],
  orgId: "org1" as string | null,
  sent: [] as Record<string, unknown>[],
  rowExternal: false,
}));

vi.mock("@/lib/db", () => {
  const chain = (rows: () => unknown[]) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const self: any = {
      from: () => self,
      innerJoin: () => self,
      where: () => self,
      limit: () => Promise.resolve(rows()),
    };
    return self;
  };
  return { db: { select: (cols: Record<string, unknown>) => chain(() => ("role" in cols || "userId" in cols ? h.memberRows : h.userRows)) } };
});
vi.mock("@/lib/automations/external-provenance", () => ({
  isExternalContext: vi.fn(async (c: { event?: string }) => c.event === "webhook_inbound" || h.rowExternal),
}));
vi.mock("@/lib/ai/org-scope", () => ({ orgIdForAutomation: vi.fn(async () => h.orgId) }));
vi.mock("@/lib/email/send", () => ({
  sendEmail: vi.fn(async (m: Record<string, unknown>) => {
    h.sent.push(m);
    return { success: true };
  }),
}));

import { sendEmailAction, sanitizeEmailHtml } from "../send-email";

const automation = { id: "a1", name: "A", spaceId: "s1", databaseId: null } as never;
const hook = (body: unknown) => ({ event: "webhook_inbound", variables: { body } }) as never;

describe("send_email déclenché par un webhook entrant (item 49)", () => {
  beforeEach(() => {
    h.sent = [];
    h.userRows = [];
    h.memberRows = [];
    h.orgId = "org1";
    h.rowExternal = false;
  });

  it("refuse un destinataire issu du webhook qui n'est pas membre de l'organisation", async () => {
    h.memberRows = [];
    await expect(
      sendEmailAction.execute(
        { to: "{{variables.body.email}}", subject: "s", text: "t" },
        automation,
        hook({ email: "victime@example.org" })
      )
    ).rejects.toThrow(/organisation/i);
    expect(h.sent).toHaveLength(0);
  });

  it("accepte un membre de l'organisation", async () => {
    h.memberRows = [{ userId: "u1" }];
    await sendEmailAction.execute(
      { to: "{{variables.body.email}}", subject: "s", text: "t" },
      automation,
      hook({ email: "membre@example.org" })
    );
    expect(h.sent).toHaveLength(1);
  });

  it("refuse si l'organisation est indéterminée (fermé par défaut)", async () => {
    h.orgId = null;
    h.memberRows = [{ userId: "u1" }];
    await expect(
      sendEmailAction.execute({ to: "{{variables.body.email}}", subject: "s", text: "t" }, automation, hook({ email: "a@b.fr" }))
    ).rejects.toThrow();
  });

  it("adresse littérale de l'auteur : libre même sous webhook", async () => {
    await sendEmailAction.execute({ to: "ops@example.com", subject: "s", text: "t" }, automation, hook({}));
    expect(h.sent).toHaveLength(1);
  });

  it("hors webhook, le destinataire interpolé reste libre (comportement inchangé)", async () => {
    await sendEmailAction.execute(
      { to: "{{cells.mail}}", subject: "s", text: "t" },
      automation,
      { event: "row_created", cells: { mail: "x@y.fr" } } as never
    );
    expect(h.sent).toHaveLength(1);
  });

  it("échappe le HTML des variables du webhook dans le corps", async () => {
    h.memberRows = [{ userId: "u1" }];
    await sendEmailAction.execute(
      { to: "{{variables.body.email}}", subject: "s", html: "<p>{{variables.body.msg}}</p>" },
      automation,
      hook({ email: "m@x.fr", msg: '<a href="https://evil.test">cliquez</a>' })
    );
    const html = String(h.sent[0].html);
    expect(html).not.toContain("<a ");
    expect(html).toContain("&lt;a");
  });

  it("retire les retours à la ligne de l'objet issu du webhook", async () => {
    h.memberRows = [{ userId: "u1" }];
    await sendEmailAction.execute(
      { to: "{{variables.body.email}}", subject: "Hi {{variables.body.s}}", text: "t" },
      automation,
      hook({ email: "m@x.fr", s: "a\r\nBcc: x@y.z" })
    );
    expect(String(h.sent[0].subject)).not.toMatch(/[\r\n]/);
  });

  it("cascade : une ligne issue d'un webhook garde la contrainte sous un autre déclencheur", async () => {
    h.rowExternal = true;
    await expect(
      sendEmailAction.execute(
        { to: "{{cells.mail}}", subject: "s", text: "t" },
        automation,
        { event: "row_created", databaseId: "d", rowId: "r", cells: { mail: "victime@example.org" } } as never
      )
    ).rejects.toThrow(/organisation/i);
    expect(h.sent).toHaveLength(0);
  });

  it("accusé de réception : destinataire externe autorisé quand l'auteur le déclare", async () => {
    await sendEmailAction.execute(
      { to: "{{variables.body.email}}", subject: "Reçu", text: "t", allowExternalRecipient: true },
      automation,
      hook({ email: "soumissionnaire@example.org" })
    );
    expect(h.sent).toHaveLength(1);
  });

  it("le refus indique comment déclarer un accusé de réception", async () => {
    await expect(
      sendEmailAction.execute(
        { to: "{{variables.body.email}}", subject: "s", text: "t" },
        automation,
        hook({ email: "x@example.org" })
      )
    ).rejects.toThrow(/destinataire externe/i);
  });
});

describe("assainisseur du courriel d'automatisme (A6)", () => {
  it("conserve titres, gras, tableau et styles de couleur", () => {
    const out = sanitizeEmailHtml(
      '<h2 style="color:#cc0000;position:fixed">Récap</h2><b>gras</b><table><tbody><tr><th>A</th><td style="text-align:right">1</td></tr></tbody></table><hr><code>x</code>'
    );
    expect(out).toContain("<h2");
    expect(out).toContain("color:#cc0000");
    expect(out).not.toContain("position");
    expect(out).toContain("<b>gras</b>");
    expect(out).toContain("<table>");
    expect(out).toContain("<th>A</th>");
    expect(out).toContain("<hr />");
    expect(out).toContain("<code>x</code>");
  });

  it("image en https seulement", () => {
    const out = sanitizeEmailHtml('<img src="https://cdn.example.org/a.png" alt="a"><img src="http://x.test/b.png"><img src="javascript:alert(1)">');
    expect(out).toContain('src="https://cdn.example.org/a.png"');
    expect(out).not.toContain("http://x.test");
    expect(out).not.toContain("javascript");
  });

  it("garde les vecteurs fermés : script, handlers, iframe, url() dans style", () => {
    const out = sanitizeEmailHtml(
      '<script>alert(1)</script><p onclick="x()" style="background:url(https://e.test/t)">a</p><iframe src="https://e.test"></iframe><a href="javascript:x">l</a>'
    );
    expect(out).not.toMatch(/script|onclick|iframe|url\(|javascript/i);
  });
});
