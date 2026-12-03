/**
 * Item 45 (F2) : l'appartenance réelle (organisation, équipe, espace) est la
 * source de vérité de l'accès à un canal ; la ligne chat_channel_members seule
 * ne suffit plus.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const DRIZZLE_NAME = Symbol.for("drizzle:Name");
const h = vi.hoisted(() => ({
  rows: {} as Record<string, unknown[]>,
  deletes: [] as string[],
  perm: vi.fn(),
}));

function chain(getRows: () => unknown[]) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    then: (resolve: (v: unknown[]) => void, reject?: (e: unknown) => void) =>
      Promise.resolve(getRows()).then(resolve, reject),
  };
  for (const m of ["innerJoin", "leftJoin", "where", "orderBy", "limit", "returning"]) {
    self[m] = vi.fn(() => self);
  }
  return self;
}

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => {
      let table = "";
      const self = chain(() => h.rows[table] ?? []);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      self.from = vi.fn((t: any) => {
        table = t?.[DRIZZLE_NAME] ?? "";
        return self;
      });
      return self;
    }),
    delete: vi.fn((t) => {
      const name = (t as Record<symbol, string>)[DRIZZLE_NAME];
      h.deletes.push(name);
      return chain(() => h.rows[`deleted:${name}`] ?? []);
    }),
  },
}));
// Permission d'espace : la fonction canonique, jamais recalculée à la main (règle du projet).
vi.mock("@/lib/auth/check-access", () => ({ getSpacePermission: (...a: unknown[]) => h.perm(...a) }));
vi.mock("@/lib/logger", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { canAccessChannel, removeUserFromTeamChannels, removeUserFromOrgChannels, registerChatEvictor } from "./channel-access";

const base = (type: string) => ({ type, teamId: "t1", spaceId: "s1", organizationId: "org-a" });

beforeEach(() => {
  h.rows = {};
  h.deletes = [];
  h.perm.mockReset().mockResolvedValue(null);
});

describe("canAccessChannel", () => {
  it("refuse sans ligne de membre de canal", async () => {
    expect(await canAccessChannel("u1", "c1", "org-a")).toBe(false);
  });

  it("refuse un membre d'un canal d'équipe qui a quitté l'équipe", async () => {
    h.rows.chat_channel_members = [base("team")];
    h.rows.organization_members = [{ userId: "u1" }];
    h.rows.team_members = [];
    expect(await canAccessChannel("u1", "c1", "org-a")).toBe(false);
  });

  it("accepte un membre actuel de l'équipe", async () => {
    h.rows.chat_channel_members = [base("team")];
    h.rows.organization_members = [{ userId: "u1" }];
    h.rows.team_members = [{ userId: "u1" }];
    expect(await canAccessChannel("u1", "c1", "org-a")).toBe(true);
  });

  it("refuse un canal d'espace quand la permission d'espace canonique est nulle", async () => {
    h.rows.chat_channel_members = [base("space")];
    h.rows.organization_members = [{ userId: "u1" }];
    expect(await canAccessChannel("u1", "c1", "org-a")).toBe(false);
    expect(h.perm).toHaveBeenCalledWith("u1", "s1");
  });

  it("accepte un canal d'espace dès que getSpacePermission rend un niveau (équipe, équipe propriétaire, rôle admin, espace d'organisation)", async () => {
    h.rows.chat_channel_members = [base("space")];
    h.rows.organization_members = [{ userId: "u1" }];
    // Aucune ligne space_permissions ni ownerUserId : seul le calcul canonique l'accorde.
    for (const level of ["viewer", "editor", "admin"]) {
      h.perm.mockResolvedValue(level);
      expect(await canAccessChannel("u1", "c1", "org-a")).toBe(true);
    }
  });

  it("refuse quand l'utilisateur a quitté l'organisation du canal", async () => {
    h.rows.chat_channel_members = [base("direct")];
    h.rows.organization_members = [];
    expect(await canAccessChannel("u1", "c1", "org-a")).toBe(false);
  });

  it("accepte un canal direct entre membres de l'organisation", async () => {
    h.rows.chat_channel_members = [base("direct")];
    h.rows.organization_members = [{ userId: "u1" }];
    expect(await canAccessChannel("u1", "c1", "org-a")).toBe(true);
  });
});

describe("retraits", () => {
  it("retrait d'équipe : revalide aussi les espaces dont l'équipe est propriétaire", async () => {
    h.rows.chat_channels = [{ id: "c9", type: "space", teamId: null, spaceId: "s9", organizationId: "org-a" }];
    h.rows.chat_channel_members = [{ userId: "u1" }];
    h.rows.organization_members = [{ userId: "u1" }];
    h.rows.spaces = [{ id: "s9" }];
    await removeUserFromTeamChannels("t1", "u1");
    expect(h.perm).toHaveBeenCalledWith("u1", "s9");
    expect(h.deletes).toContain("chat_channel_members");
  });

  it("retrait d'équipe : supprime la ligne de canal et expulse les sockets", async () => {
    const evict = vi.fn();
    registerChatEvictor(evict);
    h.rows.chat_channels = [{ id: "c-team" }];
    await removeUserFromTeamChannels("t1", "u1");
    expect(h.deletes).toContain("chat_channel_members");
    expect(evict).toHaveBeenCalledWith("u1", expect.arrayContaining(["c-team"]));
  });

  it("départ d'organisation : supprime ses lignes de canaux et expulse", async () => {
    const evict = vi.fn();
    registerChatEvictor(evict);
    h.rows.chat_channel_members = [{ channelId: "c1" }, { channelId: "c2" }];
    await removeUserFromOrgChannels("org-a", "u1");
    expect(h.deletes).toContain("chat_channel_members");
    expect(evict).toHaveBeenCalledWith("u1", ["c1", "c2"]);
  });
});
