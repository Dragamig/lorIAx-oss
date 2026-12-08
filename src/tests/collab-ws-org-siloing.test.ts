/**
 * Cloisonnement multi-tenant du canal WebSocket de collaboration.
 *
 * Le canal Hocuspocus authentifiait l'utilisateur par JWT puis vérifiait les
 * droits documentaires sans aucun filtre d'organisation, avec un bypass
 * inconditionnel pour les rôles admin/super_admin : un administrateur global de
 * l'org A pouvait ouvrir une session de collaboration sur un document de
 * l'org B à partir de son seul UUID, et donc le lire et le modifier.
 *
 * L'organisation est désormais résolue à l'émission du jeton (contexte HTTP) et
 * transportée dans sa charge utile signée ; la validation refuse tout document
 * hors de cette organisation, admins compris, et refuse (fail-closed) les
 * jetons antérieurs au changement, qui n'en portent pas.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// Simulacre indexé par TABLE (et non par ordre d'appel) : réorganiser les
// requêtes de `auth-ws` ne peut plus inverser silencieusement les verdicts.
const state = vi.hoisted(() => ({
  byTable: new Map<unknown, unknown[]>(),
  selects: 0,
}));

vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = { current: undefined };
  self.select = vi.fn(() => {
    state.selects += 1;
    return self;
  });
  self.from = vi.fn((t: unknown) => {
    self.current = t;
    return self;
  });
  self.innerJoin = vi.fn(() => self);
  self.where = vi.fn(() => self);
  self.limit = vi.fn(() => Promise.resolve(state.byTable.get(self.current) ?? []));
  return { db: self };
});

// Calcul de permission unique, partagé avec REST : simulé.
const perms = vi.hoisted(() => ({ space: null as string | null, doc: null as string | null }));
vi.mock("@/lib/auth/check-access", () => ({
  getSpacePermission: vi.fn(async () => perms.space),
  getDocumentPermission: vi.fn(async () => perms.doc),
}));

const jwtVerify = vi.hoisted(() => vi.fn());
vi.mock("jose", () => ({
  jwtVerify,
  decodeProtectedHeader: () => ({ alg: "HS256", typ: "ws+jwt" }),
  decodeJwt: () => ({ aud: "collab", iat: Math.floor(Date.now() / 1000) }),
}));
vi.mock("@/lib/auth/session-store", () => ({ isAuthSessionActive: vi.fn(async () => true) }));

import {
  checkDocumentAccess,
  checkCollabDocumentEditAccess,
  verifyWsToken,
} from "@/lib/collab/auth-ws";
import { users, documents } from "@/lib/db/schema";

const setDb = (opts: {
  user?: unknown[];
  doc?: unknown[];
  space?: string | null;
  docPerm?: string | null;
}) => {
  state.byTable = new Map<unknown, unknown[]>([
    [users, opts.user ?? []],
    [documents, opts.doc ?? []],
  ]);
  state.selects = 0;
  perms.space = opts.space ?? null;
  perms.doc = opts.docPerm ?? null;
};

const docInOrg = (organizationId: string, extra: Record<string, unknown> = {}) => [
  {
    spaceId: "space-1",
    createdBy: "someone-else",
    classification: "internal",
    organizationId,
    ownerUserId: "owner-x",
    ...extra,
  },
];
const roleOf = (globalRole: string) => [{ globalRole }];

beforeEach(() => {
  setDb({});
  jwtVerify.mockReset();
});

describe("checkDocumentAccess : lecture collaborative", () => {
  it("refuse un document d'une autre organisation à un administrateur global", async () => {
    setDb({ doc: docInOrg("org-b") });
    await expect(checkDocumentAccess("admin-org-a", "doc-org-b", "admin", "org-a")).resolves.toBe(false);
  });

  it("refuse aussi à un super_admin d'une autre organisation", async () => {
    setDb({ doc: docInOrg("org-b") });
    await expect(checkDocumentAccess("root-org-a", "doc-org-b", "super_admin", "org-a")).resolves.toBe(false);
  });

  it("accepte un administrateur dans l'organisation de son jeton", async () => {
    setDb({ doc: docInOrg("org-a"), space: "admin" });
    await expect(checkDocumentAccess("admin-org-a", "doc-org-a", "admin", "org-a")).resolves.toBe(true);
  });

  it("accepte un membre de l'espace dans l'organisation du jeton", async () => {
    setDb({ doc: docInOrg("org-a"), space: "viewer" });
    await expect(checkDocumentAccess("user-a", "doc-org-a", "editor", "org-a")).resolves.toBe(true);
  });

  it("refuse un jeton dépourvu d'organisation, sans même interroger la base", async () => {
    setDb({ doc: docInOrg("org-a") });
    await expect(checkDocumentAccess("admin-org-a", "doc-org-a", "admin", null)).resolves.toBe(false);
    expect(state.selects).toBe(0);
  });
});

describe("checkCollabDocumentEditAccess : écriture collaborative", () => {
  it("refuse l'écriture sur un document d'une autre organisation à un admin global", async () => {
    setDb({ user: roleOf("admin"), doc: docInOrg("org-b") });
    await expect(checkCollabDocumentEditAccess("admin-org-a", "doc-org-b", "org-a")).resolves.toBe(false);
  });

  it("accepte l'écriture d'un admin dans l'organisation de son jeton", async () => {
    setDb({ user: roleOf("admin"), doc: docInOrg("org-a") });
    await expect(checkCollabDocumentEditAccess("admin-org-a", "doc-org-a", "org-a")).resolves.toBe(true);
  });

  it("accepte un éditeur de l'espace dans l'organisation du jeton", async () => {
    setDb({ user: roleOf("editor"), doc: docInOrg("org-a"), space: "editor" });
    await expect(checkCollabDocumentEditAccess("user-a", "doc-org-a", "org-a")).resolves.toBe(true);
  });

  it("refuse un jeton dépourvu d'organisation", async () => {
    setDb({ user: roleOf("admin"), doc: docInOrg("org-a") });
    await expect(checkCollabDocumentEditAccess("admin-org-a", "doc-org-a", null)).resolves.toBe(false);
    expect(state.selects).toBe(0);
  });
});

describe("verifyWsToken — organisation portée par le jeton", () => {
  const userRow = [
    {
      id: "user-a",
      email: "a@org-a.test",
      name: "User A",
      globalRole: "admin",
      avatarUrl: null,
      tokenInvalidatedAt: null,
      emailVerifiedAt: new Date(),
      mustResetPassword: false,
      suspendedAt: null,
    },
  ];

  it("expose l'organisation signée dans la charge utile", async () => {
    process.env.NEXTAUTH_SECRET = "secret-de-test";
    jwtVerify.mockResolvedValue({ payload: { id: "user-a", orgId: "org-a", sid: "sid-a" } });
    setDb({ user: userRow });
    await expect(verifyWsToken("jeton", "collab")).resolves.toMatchObject({
      id: "user-a",
      orgId: "org-a",
    });
  });

  it("renvoie orgId null pour un jeton émis avant le cloisonnement", async () => {
    process.env.NEXTAUTH_SECRET = "secret-de-test";
    jwtVerify.mockResolvedValue({ payload: { id: "user-a", sid: "sid-a" } });
    setDb({ user: userRow });
    await expect(verifyWsToken("jeton-legacy", "collab")).resolves.toMatchObject({
      orgId: null,
    });
  });
});

describe("même verdict que REST dans le canal collab (items 54, I2)", () => {
  const edit = () => checkCollabDocumentEditAccess("u", "doc", "org-a");
  const view = () => checkDocumentAccess("u", "doc", "editor", "org-a");

  it("écriture refusée : viewer sur le document, éditeur d'espace", async () => {
    setDb({ user: roleOf("editor"), doc: docInOrg("org-a"), space: "editor", docPerm: "viewer" });
    await expect(edit()).resolves.toBe(false);
  });
  it("écriture autorisée : editor sur le document, viewer d'espace", async () => {
    setDb({ user: roleOf("editor"), doc: docInOrg("org-a"), space: "viewer", docPerm: "editor" });
    await expect(edit()).resolves.toBe(true);
  });
  it("sans ligne document : éditeur d'espace écrit toujours", async () => {
    setDb({ user: roleOf("editor"), doc: docInOrg("org-a"), space: "editor" });
    await expect(edit()).resolves.toBe(true);
  });
  it("sans ligne document : viewer d'espace n'écrit pas", async () => {
    setDb({ user: roleOf("editor"), doc: docInOrg("org-a"), space: "viewer" });
    await expect(edit()).resolves.toBe(false);
  });
  it("propriétaire de l'espace : écrit même avec une ligne viewer sur le document", async () => {
    setDb({ user: roleOf("editor"), doc: docInOrg("org-a", { ownerUserId: "u" }), docPerm: "viewer" });
    await expect(edit()).resolves.toBe(true);
  });
  it("propriétaire de l'espace : lit sans autre permission", async () => {
    setDb({ doc: docInOrg("org-a", { ownerUserId: "u" }) });
    await expect(view()).resolves.toBe(true);
  });
  it("droit d'espace obtenu par une équipe ou un espace d'organisation (résolu par getSpacePermission)", async () => {
    setDb({ user: roleOf("editor"), doc: docInOrg("org-a"), space: "editor" });
    await expect(edit()).resolves.toBe(true);
    await expect(view()).resolves.toBe(true);
  });
  it("lecture ouverte par une ligne document sans appartenance à l'espace", async () => {
    setDb({ doc: docInOrg("org-a"), docPerm: "viewer" });
    await expect(view()).resolves.toBe(true);
  });
  it("lecture refusée sans espace ni document", async () => {
    setDb({ doc: docInOrg("org-a") });
    await expect(view()).resolves.toBe(false);
  });
  it("classification secrète : refusée à un simple membre non auteur, ouverte à l'auteur membre", async () => {
    setDb({ doc: docInOrg("org-a", { classification: "secret" }), space: "editor" });
    await expect(view()).resolves.toBe(false);
    setDb({ doc: docInOrg("org-a", { classification: "secret", createdBy: "u" }), space: "editor" });
    await expect(view()).resolves.toBe(true);
  });
  it("l'auteur sans aucune permission n'a pas d'accès (comme REST)", async () => {
    setDb({ user: roleOf("editor"), doc: docInOrg("org-a", { createdBy: "u" }) });
    await expect(view()).resolves.toBe(false);
    await expect(edit()).resolves.toBe(false);
  });
});
