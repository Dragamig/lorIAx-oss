/**
 * Routes de conversations contre la vraie base : un autre utilisateur ou une autre organisation reçoit 404 muet.
 * Requiert RELATIONS_TEST_DATABASE_URL ; ignore sinon.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { randomUUID } from "crypto";
import { NextRequest } from "next/server";
import type { Pool } from "pg";
import { setupRowHistoryFixture } from "../../../../../lib/databases/__tests__/row-history-fixture";

const h = vi.hoisted(() => ({ db: undefined as unknown, who: { userId: "", orgId: "" } }));

vi.mock("@/lib/db", () => ({
  db: new Proxy({}, { get: (_t, k) => (h.db as Record<string | symbol, unknown>)[k] }),
}));
vi.mock("@/lib/auth/require-org-scoped", () => {
  class OrgScopeError extends Error {
    constructor(public readonly response: Response, public readonly reason: string) {
      super(reason);
    }
  }
  return {
    OrgScopeError,
    requireOrgScoped: async () => ({ user: { id: h.who.userId }, orgId: h.who.orgId, orgSlug: "x" }),
  };
});
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimitAsync: async () => ({ success: true }),
  RATE_LIMITS: { search: {} },
}));

import { createConversationWithMessage } from "@/lib/ai/cinder/history/store";
import { GET, PATCH, DELETE } from "../[id]/route";

const URL = process.env.RELATIONS_TEST_DATABASE_URL;
const DB_NAME = URL ? new globalThis.URL(URL).pathname.replace(/^\//, "") : "";
if (URL && !DB_NAME.includes("test")) {
  throw new Error(`RELATIONS_TEST_DATABASE_URL doit viser une base de test, reçu "${DB_NAME}"`);
}

describe.skipIf(!URL)("conversations routes (base réelle)", () => {
  let pool: Pool;
  let teardown: () => Promise<void>;
  const ORG_A = randomUUID();
  const ORG_B = randomUUID();
  const U1 = randomUUID();
  const U2 = randomUUID();
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
  const r = (m: string, body?: unknown) =>
    new NextRequest("http://x/api", { method: m, body: body === undefined ? undefined : JSON.stringify(body) });

  beforeAll(async () => {
    const f = await setupRowHistoryFixture(URL!, "rh_ai_conv_routes");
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
    await pool.query("DELETE FROM ai_conversations");
    await pool.query("DELETE FROM organizations");
    await pool.query("DELETE FROM users");
    await pool.query("INSERT INTO users (id) VALUES ($1),($2)", [U1, U2]);
    await pool.query("INSERT INTO organizations (id) VALUES ($1),($2)", [ORG_A, ORG_B]);
  });

  it("propriétaire : lit, renomme, supprime ; étranger : 404 muet identique, rien modifié", async () => {
    const id = randomUUID();
    await createConversationWithMessage({
      id, orgId: ORG_A, userId: U1, title: "Secret",
      message: { id: randomUUID(), parts: [{ type: "text", text: "q" }] },
    });
    const absent = randomUUID();
    const strangers = [
      { userId: U2, orgId: ORG_A },
      { userId: U1, orgId: ORG_B },
    ];
    for (const s of strangers) {
      h.who = s;
      for (const call of [
        () => GET(r("GET"), ctx(id)),
        () => PATCH(r("PATCH", { title: "pirate" }), ctx(id)),
        () => DELETE(r("DELETE"), ctx(id)),
      ]) {
        const res = await call();
        expect(res.status).toBe(404);
        expect(await res.json()).toEqual({ error: "Introuvable" });
      }
    }
    h.who = { userId: U1, orgId: ORG_A };
    const miss = await GET(r("GET"), ctx(absent));
    expect(miss.status).toBe(404);
    const row = await pool.query("SELECT title FROM ai_conversations WHERE id = $1", [id]);
    expect(row.rows[0].title).toBe("Secret");

    const got = await GET(r("GET"), ctx(id));
    expect(got.status).toBe(200);
    expect((await got.json()).messages).toHaveLength(1);
    const ren = await PATCH(r("PATCH", { title: "Nouveau" }), ctx(id));
    expect(await ren.json()).toEqual({ id, title: "Nouveau" });
    const del = await DELETE(r("DELETE"), ctx(id));
    expect(await del.json()).toEqual({ ok: true });
    expect((await pool.query("SELECT 1 FROM ai_conversations WHERE id = $1", [id])).rows).toHaveLength(0);
  });

  it("GET renvoie une réponse vide interrompue", async () => {
    const id = randomUUID();
    await createConversationWithMessage({
      id, orgId: ORG_A, userId: U1, title: "t",
      message: { id: randomUUID(), parts: [{ type: "text", text: "q" }] },
    });
    await pool.query(
      "INSERT INTO ai_conversation_messages (conversation_id, role, parts, status) VALUES ($1,'assistant','[]','interrupted')",
      [id],
    );
    const body = await (await GET(r("GET"), ctx(id))).json();
    expect(body.messages).toHaveLength(2);
    expect(body.messages[1].metadata).toEqual({ status: "interrupted" });
  });
});
