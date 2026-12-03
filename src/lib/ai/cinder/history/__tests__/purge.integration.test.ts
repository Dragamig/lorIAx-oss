/**
 * Purge des conversations contre la vraie base : délais par organisation, propositions, lots, verrous, courses.
 * Requiert RELATIONS_TEST_DATABASE_URL ; ignore sinon.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { randomUUID } from "crypto";
import type { Pool } from "pg";
import { setupRowHistoryFixture } from "../../../../databases/__tests__/row-history-fixture";

const h = vi.hoisted(() => ({
  db: undefined as unknown,
  failOrg: null as string | null,
  logError: vi.fn(),
  logInfo: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: new Proxy({}, { get: (_t, k) => (h.db as Record<string | symbol, unknown>)[k] }),
}));
vi.mock("@/lib/logger", () => ({
  logger: { error: h.logError, info: h.logInfo },
  default: { error: h.logError, info: h.logInfo },
}));
vi.mock("../retention-settings", async () => {
  const actual = await vi.importActual<typeof import("../retention-settings")>("../retention-settings");
  return {
    ...actual,
    getHistoryRetention: async (orgId: string) => {
      if (h.failOrg === orgId) throw new Error("lecture impossible");
      return actual.getHistoryRetention(orgId);
    },
  };
});

import { purgeExpiredConversations } from "../purge";
import { appendMessage } from "../store";

const URL = process.env.RELATIONS_TEST_DATABASE_URL;
const DB_NAME = URL ? new globalThis.URL(URL).pathname.replace(/^\//, "") : "";
if (URL && !DB_NAME.includes("test")) {
  throw new Error(`RELATIONS_TEST_DATABASE_URL doit viser une base de test, reçu "${DB_NAME}"`);
}

describe.skipIf(!URL)("purge des conversations", () => {
  let pool: Pool;
  let teardown: () => Promise<void>;
  const ORG_A = randomUUID();
  const ORG_B = randomUUID();
  const ORG_C = randomUUID();
  const U1 = randomUUID();
  const DB_ID = randomUUID();

  const setRetention = (orgId: string, value: unknown) =>
    pool.query(
      `INSERT INTO system_settings (key, value) VALUES ($1, $2::jsonb)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [`ai_history:${orgId}`, JSON.stringify(value)],
    );
  /** Conversation avec un message, dernier message à now() - interval. */
  const make = async (orgId: string, ageSql: string, createdSql = ageSql) => {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO ai_conversations (id, org_id, user_id, title, created_at, last_message_at)
       VALUES ($1,$2,$3,'SECRET-TITRE', now() - interval '${createdSql}', now() - interval '${ageSql}')`,
      [id, orgId, U1],
    );
    await pool.query(
      `INSERT INTO ai_conversation_messages (conversation_id, role, parts) VALUES ($1,'user','[{"type":"text","text":"SECRET-TEXTE"}]')`,
      [id],
    );
    return id;
  };
  const exists = async (id: string) =>
    Number((await pool.query("SELECT count(*) n FROM ai_conversations WHERE id = $1", [id])).rows[0].n) === 1;
  const addProposal = async (convId: string, status: string, orgId: string) => {
    const id = randomUUID();
    const msg = (await pool.query("SELECT id FROM ai_conversation_messages WHERE conversation_id = $1", [convId])).rows[0].id;
    await pool.query(
      `INSERT INTO ai_proposals (id, org_id, user_id, database_id, status, conversation_id, message_id, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7, now() + interval '1 day')`,
      [id, orgId, U1, DB_ID, status, convId, msg],
    );
    return id;
  };

  beforeAll(async () => {
    const f = await setupRowHistoryFixture(URL!, "rh_ai_conv_purge");
    pool = f.pool;
    teardown = f.teardown;
    h.db = f.db;
    await pool.query(`
      CREATE TABLE organizations (id uuid PRIMARY KEY);
      CREATE TABLE system_settings (key varchar PRIMARY KEY, value jsonb, updated_at timestamptz DEFAULT now());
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
    h.failOrg = null;
    h.logError.mockReset();
    h.logInfo.mockReset();
    await pool.query("DELETE FROM ai_proposals");
    await pool.query("DELETE FROM ai_conversations");
    await pool.query("DELETE FROM system_settings");
    await pool.query("DELETE FROM organizations");
    await pool.query("DELETE FROM users");
    await pool.query("INSERT INTO users (id) VALUES ($1)", [U1]);
    await pool.query("INSERT INTO organizations (id) VALUES ($1),($2),($3)", [ORG_A, ORG_B, ORG_C]);
  });

  it("applique le délai de chaque organisation, messages supprimés en cascade", async () => {
    await setRetention(ORG_A, { retentionDays: 7 });
    await setRetention(ORG_B, { retentionDays: 365 });
    const a10 = await make(ORG_A, "10 days");
    const b10 = await make(ORG_B, "10 days");
    const b400 = await make(ORG_B, "400 days");
    const c31 = await make(ORG_C, "31 days");
    const c29 = await make(ORG_C, "29 days");
    const res = await purgeExpiredConversations();
    expect(await exists(a10)).toBe(false);
    expect(await exists(b10)).toBe(true);
    expect(await exists(b400)).toBe(false);
    expect(await exists(c31)).toBe(false);
    expect(await exists(c29)).toBe(true);
    expect(res).toEqual({ conversations: 3, organizations: 3, failedOrganizations: 0 });
    for (const id of [a10, b400, c31]) {
      const n = (await pool.query("SELECT count(*) n FROM ai_conversation_messages WHERE conversation_id = $1", [id])).rows[0].n;
      expect(Number(n)).toBe(0);
    }
  });

  it.each([[{ retentionDays: 3 }], ["abc"], [0]])("réglage corrompu %j vaut 30 jours", async (bad) => {
    await setRetention(ORG_A, bad);
    const young = await make(ORG_A, "10 days");
    const old = await make(ORG_A, "31 days");
    await purgeExpiredConversations();
    expect(await exists(young)).toBe(true);
    expect(await exists(old)).toBe(false);
  });

  it("le délai court depuis le dernier message, pas la création", async () => {
    await setRetention(ORG_A, { retentionDays: 7 });
    const active = await make(ORG_A, "1 day", "400 days");
    const edge = await make(ORG_A, "6 days 23 hours");
    await purgeExpiredConversations();
    expect(await exists(active)).toBe(true);
    expect(await exists(edge)).toBe(true);
  });

  it("juste après la borne : 7 jours et 1 heure sont supprimés pour un délai de 7", async () => {
    await setRetention(ORG_A, { retentionDays: 7 });
    const just = await make(ORG_A, "7 days 1 hour");
    await purgeExpiredConversations();
    expect(await exists(just)).toBe(false);
  });

  it("propositions : supprimables supprimées, appliquées détachées, autre organisation intacte", async () => {
    await setRetention(ORG_A, { retentionDays: 7 });
    const conv = await make(ORG_A, "10 days");
    const gone = [];
    for (const s of ["pending", "dismissed", "stale", "expired", "failed"]) gone.push(await addProposal(conv, s, ORG_A));
    const kept = [];
    for (const s of ["applied", "undone", "applying"]) kept.push(await addProposal(conv, s, ORG_A));
    const foreign = await addProposal(conv, "pending", ORG_B);
    await purgeExpiredConversations();
    for (const id of gone) {
      expect(Number((await pool.query("SELECT count(*) n FROM ai_proposals WHERE id = $1", [id])).rows[0].n)).toBe(0);
    }
    for (const id of kept) {
      const r = (await pool.query("SELECT conversation_id, message_id FROM ai_proposals WHERE id = $1", [id])).rows;
      expect(r).toEqual([{ conversation_id: null, message_id: null }]);
    }
    const f = (await pool.query("SELECT conversation_id FROM ai_proposals WHERE id = $1", [foreign])).rows;
    expect(f).toHaveLength(1);
  });

  it("traite par lots et reste idempotent", async () => {
    await setRetention(ORG_A, { retentionDays: 7 });
    for (let i = 0; i < 5; i++) await make(ORG_A, "10 days");
    expect(await purgeExpiredConversations({ batchSize: 2 })).toEqual({
      conversations: 5,
      organizations: 1,
      failedOrganizations: 0,
    });
    expect((await purgeExpiredConversations({ batchSize: 2 })).conversations).toBe(0);
  });

  it("abandonne sans erreur quand le verrou advisory est tenu ailleurs", async () => {
    await setRetention(ORG_A, { retentionDays: 7 });
    const id = await make(ORG_A, "10 days");
    const holder = await pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT pg_advisory_xact_lock(hashtextextended('ai-conversations-purge', 0))");
      const res = await purgeExpiredConversations();
      expect(res.conversations).toBe(0);
      expect(res.failedOrganizations).toBe(0);
      expect(await exists(id)).toBe(true);
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    expect((await purgeExpiredConversations()).conversations).toBe(1);
  });

  it("ignore une conversation verrouillée en ligne (SKIP LOCKED) et la reprend ensuite", async () => {
    await setRetention(ORG_A, { retentionDays: 7 });
    const locked = await make(ORG_A, "10 days");
    const free = await make(ORG_A, "10 days");
    const holder = await pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT id FROM ai_conversations WHERE id = $1 FOR UPDATE", [locked]);
      const res = await purgeExpiredConversations();
      expect(res.conversations).toBe(1);
      expect(await exists(free)).toBe(false);
      expect(await exists(locked)).toBe(true);
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    await purgeExpiredConversations();
    expect(await exists(locked)).toBe(false);
  });

  it("course : un message avant la purge sauve la conversation, après suppression rend false", async () => {
    await setRetention(ORG_A, { retentionDays: 7 });
    const saved = await make(ORG_A, "10 days");
    const lost = await make(ORG_A, "10 days");
    const scope = { orgId: ORG_A, userId: U1 };
    const ok = await appendMessage({ conversationId: saved, ...scope, id: randomUUID(), role: "user", parts: [], status: "complete" });
    expect(ok).toBe(true);
    await purgeExpiredConversations();
    expect(await exists(saved)).toBe(true);
    expect(await exists(lost)).toBe(false);
    const late = await appendMessage({ conversationId: lost, ...scope, id: randomUUID(), role: "user", parts: [], status: "complete" });
    expect(late).toBe(false);
  });

  it("l'échec d'une organisation n'arrête pas les autres et ne journalise aucun contenu", async () => {
    await setRetention(ORG_A, { retentionDays: 7 });
    await setRetention(ORG_B, { retentionDays: 7 });
    const a = await make(ORG_A, "10 days");
    const b = await make(ORG_B, "10 days");
    h.failOrg = ORG_A;
    const res = await purgeExpiredConversations();
    expect(res).toEqual({ conversations: 1, organizations: 1, failedOrganizations: 1 });
    expect(await exists(a)).toBe(true);
    expect(await exists(b)).toBe(false);
    expect(h.logError).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(h.logError.mock.calls, (_k, v) => (v instanceof Error ? v.message : v));
    expect(logged).not.toContain("SECRET");
  });
});
