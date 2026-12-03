/**
 * Magasin d'historique contre la vraie base : cloisonnement organisation et utilisateur, atomicité, suppression.
 * Requiert RELATIONS_TEST_DATABASE_URL ; ignore sinon.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { randomUUID } from "crypto";
import type { Pool } from "pg";
import { setupRowHistoryFixture } from "../../../../databases/__tests__/row-history-fixture";

const h = vi.hoisted(() => ({ db: undefined as unknown }));

vi.mock("@/lib/db", () => ({
  db: new Proxy({}, { get: (_t, k) => (h.db as Record<string | symbol, unknown>)[k] }),
}));

import {
  createConversationWithMessage,
  appendMessage,
  getOwnConversation,
  loadMessages,
  listConversations,
  renameConversation,
  deleteConversation,
  deleteUserConversationsInOrg,
  countUserConversationsInOrg,
  linkProposalsToMessage,
} from "../store";

const URL = process.env.RELATIONS_TEST_DATABASE_URL;
const DB_NAME = URL ? new globalThis.URL(URL).pathname.replace(/^\//, "") : "";
if (URL && !DB_NAME.includes("test")) {
  throw new Error(`RELATIONS_TEST_DATABASE_URL doit viser une base de test, reçu "${DB_NAME}"`);
}

const parts = (t: string) => [{ type: "text" as const, text: t }];

describe.skipIf(!URL)("conversations store", () => {
  let pool: Pool;
  let teardown: () => Promise<void>;
  const ORG_A = randomUUID();
  const ORG_B = randomUUID();
  const U1 = randomUUID();
  const U2 = randomUUID();
  const DB_ID = randomUUID();
  const A1 = { orgId: ORG_A, userId: U1 };

  const make = async (title = "Titre", scope = A1) => {
    const id = randomUUID();
    await createConversationWithMessage({ id, ...scope, title, message: { id: randomUUID(), parts: parts("q") } });
    return id;
  };
  const count = async (sql: string, p: unknown[] = []) => Number((await pool.query(sql, p)).rows[0].n);
  const addProposal = async (convId: string, status: string, scope = A1) => {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO ai_proposals (id, org_id, user_id, database_id, status, conversation_id, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6, now() + interval '1 day')`,
      [id, scope.orgId, scope.userId, DB_ID, status, convId],
    );
    return id;
  };

  beforeAll(async () => {
    const f = await setupRowHistoryFixture(URL!, "rh_ai_conversations");
    pool = f.pool;
    teardown = f.teardown;
    h.db = f.db;
    await pool.query(`
      CREATE TABLE organizations (id uuid PRIMARY KEY);
      CREATE TABLE ai_conversations (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title varchar(120) NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        last_message_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE ai_conversation_messages (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        conversation_id uuid NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
        seq bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
        role varchar(16) NOT NULL,
        parts jsonb NOT NULL,
        status varchar(16) NOT NULL DEFAULT 'complete',
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TYPE ai_proposal_status AS ENUM ('pending','applying','applied','dismissed','stale','undone','expired','failed');
      CREATE TABLE ai_proposals (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        org_id uuid NOT NULL,
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        database_id uuid NOT NULL,
        status ai_proposal_status NOT NULL DEFAULT 'pending',
        conversation_id uuid REFERENCES ai_conversations(id) ON DELETE SET NULL,
        message_id uuid REFERENCES ai_conversation_messages(id) ON DELETE SET NULL,
        expires_at timestamptz NOT NULL
      );
    `);
  });
  afterAll(async () => {
    await teardown();
  });

  beforeEach(async () => {
    await pool.query("DELETE FROM ai_proposals");
    await pool.query("DELETE FROM ai_conversations");
    await pool.query("DELETE FROM organizations");
    await pool.query("DELETE FROM users");
    await pool.query("INSERT INTO users (id) VALUES ($1),($2)", [U1, U2]);
    await pool.query("INSERT INTO organizations (id) VALUES ($1),($2)", [ORG_A, ORG_B]);
  });

  it("createConversationWithMessage est atomique", async () => {
    const id = randomUUID();
    const dup = randomUUID();
    await createConversationWithMessage({ id: randomUUID(), ...A1, title: "x", message: { id: dup, parts: parts("q") } });
    await expect(
      createConversationWithMessage({ id, ...A1, title: "y", message: { id: dup, parts: parts("q") } }),
    ).rejects.toThrow();
    expect(await count("SELECT count(*) n FROM ai_conversations WHERE id = $1", [id])).toBe(0);
    await expect(
      createConversationWithMessage({ id: randomUUID(), orgId: randomUUID(), userId: U1, title: "z", message: { id: randomUUID(), parts: parts("q") } }),
    ).rejects.toThrow();
  });

  it("lecture, ajout, renommage, suppression cloisonnés", async () => {
    const id = await make("Secret");
    const others = [
      { orgId: ORG_A, userId: U2 },
      { orgId: ORG_B, userId: U1 },
    ];
    for (const o of others) {
      expect(await getOwnConversation({ id, ...o })).toBeNull();
      expect(await loadMessages({ conversationId: id, ...o })).toEqual([]);
      expect(
        await appendMessage({ conversationId: id, ...o, id: randomUUID(), role: "assistant", parts: parts("r"), status: "complete" }),
      ).toBe(false);
      expect(await renameConversation({ id, ...o, title: "pirate" })).toBe(false);
      expect(await deleteConversation({ id, ...o })).toBe(false);
    }
    expect((await getOwnConversation({ id, ...A1 }))?.title).toBe("Secret");
    expect(await count("SELECT count(*) n FROM ai_conversation_messages WHERE conversation_id = $1", [id])).toBe(1);
    expect(
      await appendMessage({ conversationId: id, ...A1, id: randomUUID(), role: "assistant", parts: parts("r"), status: "interrupted" }),
    ).toBe(true);
    const msgs = await loadMessages({ conversationId: id, ...A1 });
    expect(msgs.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(msgs[1].metadata).toEqual({ status: "interrupted" });
    expect(await renameConversation({ id, ...A1, title: "Nouveau" })).toBe(true);
  });

  it("loadMessages garde les lignes vides interrompues ou en erreur, retire les vides complètes", async () => {
    const id = await make("Vide");
    await appendMessage({ conversationId: id, ...A1, id: randomUUID(), role: "assistant", parts: [], status: "interrupted" });
    await appendMessage({ conversationId: id, ...A1, id: randomUUID(), role: "assistant", parts: [], status: "error" });
    await appendMessage({ conversationId: id, ...A1, id: randomUUID(), role: "assistant", parts: [], status: "complete" });
    const msgs = await loadMessages({ conversationId: id, ...A1 });
    expect(msgs.map((m) => (m.metadata as { status: string }).status)).toEqual(["complete", "interrupted", "error"]);
  });

  it("appendMessage renvoie false pour une conversation inexistante", async () => {
    expect(
      await appendMessage({ conversationId: randomUUID(), ...A1, id: randomUUID(), role: "assistant", parts: parts("r"), status: "complete" }),
    ).toBe(false);
  });

  it("listConversations : siennes, q insensible à la casse, % littéral, tri récent", async () => {
    const a = await make("Budget 2026");
    await make("Autre", { orgId: ORG_A, userId: U2 });
    await make("Autre org", { orgId: ORG_B, userId: U1 });
    await make("100% fiable");
    await make("1000 fiable");
    await pool.query("UPDATE ai_conversations SET last_message_at = now() + interval '1 hour' WHERE id = $1", [a]);
    const all = await listConversations(A1);
    expect(all).toHaveLength(3);
    expect(all[0].id).toBe(a);
    expect((await listConversations({ ...A1, q: "BUDGET" })).map((r) => r.id)).toEqual([a]);
    expect((await listConversations({ ...A1, q: "%" })).map((r) => r.title)).toEqual(["100% fiable"]);
  });

  it("deleteConversation supprime les pending et garde une applied détachée", async () => {
    const id = await make();
    const pending = await addProposal(id, "pending");
    const applied = await addProposal(id, "applied");
    expect(await deleteConversation({ id, ...A1 })).toBe(true);
    expect(await count("SELECT count(*) n FROM ai_proposals WHERE id = $1", [pending])).toBe(0);
    const r = await pool.query("SELECT conversation_id FROM ai_proposals WHERE id = $1", [applied]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].conversation_id).toBeNull();
    expect(await count("SELECT count(*) n FROM ai_conversation_messages")).toBe(0);
  });

  it("deleteConversation : applying garde sa ligne, dismissed et failed partent, non-propriétaire sans effet", async () => {
    const id = await make();
    const applying = await addProposal(id, "applying");
    const dismissed = await addProposal(id, "dismissed");
    const failed = await addProposal(id, "failed");
    expect(await deleteConversation({ id, orgId: ORG_A, userId: U2 })).toBe(false);
    expect(await deleteConversation({ id, orgId: ORG_B, userId: U1 })).toBe(false);
    expect(await count("SELECT count(*) n FROM ai_proposals")).toBe(3);
    expect(await deleteConversation({ id, ...A1 })).toBe(true);
    expect(await count("SELECT count(*) n FROM ai_proposals WHERE id = ANY($1)", [[dismissed, failed]])).toBe(0);
    const r = await pool.query("SELECT conversation_id FROM ai_proposals WHERE id = $1", [applying]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].conversation_id).toBeNull();
  });

  it("deleteUserConversationsInOrg applique la règle des propositions", async () => {
    const id = await make();
    const pending = await addProposal(id, "pending");
    const undone = await addProposal(id, "undone");
    const otherId = await make("u2", { orgId: ORG_A, userId: U2 });
    const otherPending = await addProposal(otherId, "pending", { orgId: ORG_A, userId: U2 });
    await (h.db as { transaction: (f: (tx: never) => Promise<number>) => Promise<number> }).transaction((tx) =>
      deleteUserConversationsInOrg(tx as never, A1),
    );
    expect(await count("SELECT count(*) n FROM ai_proposals WHERE id = $1", [pending])).toBe(0);
    expect((await pool.query("SELECT conversation_id FROM ai_proposals WHERE id = $1", [undone])).rows[0].conversation_id).toBeNull();
    expect(await count("SELECT count(*) n FROM ai_proposals WHERE id = $1", [otherPending])).toBe(1);
  });

  it("linkProposalsToMessage ne lie que les propositions du couple", async () => {
    const id = await make();
    const mid = (await loadMessages({ conversationId: id, ...A1 }))[0].id;
    const mine = await addProposal(id, "pending");
    const theirs = await addProposal(id, "pending", { orgId: ORG_A, userId: U2 });
    await linkProposalsToMessage({ ...A1, conversationId: id, messageId: mid, proposalIds: [mine, theirs] });
    const r = await pool.query("SELECT id, message_id FROM ai_proposals");
    expect(r.rows.find((x) => x.id === mine).message_id).toBe(mid);
    expect(r.rows.find((x) => x.id === theirs).message_id).toBeNull();
  });

  it("deleteUserConversationsInOrg et count : seulement le couple visé", async () => {
    await make();
    await make();
    const other = await make("u2", { orgId: ORG_A, userId: U2 });
    const otherOrg = await make("orgB", { orgId: ORG_B, userId: U1 });
    expect(await countUserConversationsInOrg(A1)).toBe(2);
    const n = await (h.db as { transaction: (f: (tx: never) => Promise<number>) => Promise<number> }).transaction((tx) =>
      deleteUserConversationsInOrg(tx as never, A1),
    );
    expect(n).toBe(2);
    expect(await countUserConversationsInOrg(A1)).toBe(0);
    expect(await getOwnConversation({ id: other, orgId: ORG_A, userId: U2 })).not.toBeNull();
    expect(await getOwnConversation({ id: otherOrg, orgId: ORG_B, userId: U1 })).not.toBeNull();
  });

  it("la suppression de l'utilisateur ou de l'organisation cascade", async () => {
    await make();
    await make("b", { orgId: ORG_B, userId: U1 });
    await pool.query("DELETE FROM organizations WHERE id = $1", [ORG_A]);
    expect(await count("SELECT count(*) n FROM ai_conversations WHERE org_id = $1", [ORG_A])).toBe(0);
    await pool.query("DELETE FROM users WHERE id = $1", [U1]);
    expect(await count("SELECT count(*) n FROM ai_conversations")).toBe(0);
    expect(await count("SELECT count(*) n FROM ai_conversation_messages")).toBe(0);
  });
});
