/** ASVS V6.3.4 : CalDAV applique les contrôles d'état de compte. */
import { describe, it, expect, vi, beforeEach } from "vitest";

const dbState = vi.hoisted(() => ({ queue: [] as unknown[][] }));

vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    select: vi.fn(() => self),
    from: vi.fn(() => self),
    where: vi.fn(() => self),
    limit: vi.fn(() => Promise.resolve(dbState.queue.shift() ?? [])),
  };
  return { db: self };
});

const bcryptCompare = vi.hoisted(() => vi.fn(async () => true));
vi.mock("bcryptjs", () => ({ default: { compare: bcryptCompare } }));

const hasVerifiedFactor = vi.hoisted(() => vi.fn(async () => false));
vi.mock("@/lib/auth/mfa/service", () => ({ hasVerifiedFactor }));

const resolveApiKey = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/api-key", () => ({
  resolveApiKey,
  // `hasScope` reste la vraie logique : c'est elle qu'on veut exercer.
  hasScope: (scopes: string[], required: string) => scopes.includes(required),
}));

vi.mock("@/lib/calendar/permissions", () => ({
  checkCalendarAccess: vi.fn(async () => false),
}));
const checkFeature = vi.hoisted(() => vi.fn(async () => false));
vi.mock("@/lib/modules/hooks", () => ({
  getHooks: () => ({ entitlements: { hasFeature: checkFeature } }),
}));
vi.mock("@/lib/calendar/ical", () => ({ generateICalendar: vi.fn(() => "") }));
vi.mock("@/lib/org/get-request-org", () => ({ getRequestOrgId: vi.fn(async () => null) }));
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { authenticateCalDAV, CalDavApiKeyRequiredError } from "@/lib/calendar/caldav-server";

let seq = 0;
const freshEmail = () => `az23-${Date.now()}-${seq++}@example.test`;
const freshIp = () => `198.51.100.${(seq++ % 200) + 1}`;

const dbUser = (email: string, extra: Record<string, unknown> = {}) => [
  {
    id: "user-1",
    email,
    name: "Utilisateur",
    passwordHash: "$2a$12$hash",
    globalRole: "user",
    capabilities: [],
    avatarUrl: null,
    mustResetPassword: false,
    ...extra,
  },
];

const basicRequest = (email: string, password: string, ip: string) =>
  new Request("http://localhost/api/caldav/", {
    headers: {
      authorization: "Basic " + Buffer.from(`${email}:${password}`).toString("base64"),
      "x-forwarded-for": ip,
    },
  });

const bearerRequest = (ip: string) =>
  new Request("http://localhost/api/caldav/", {
    headers: { authorization: "Bearer lrx_cle", "x-forwarded-for": ip },
  });

beforeEach(() => {
  dbState.queue = [];
  bcryptCompare.mockClear();
  bcryptCompare.mockResolvedValue(true as never);
  resolveApiKey.mockReset();
  delete process.env.REDIS_URL;
});


describe("V6.3.4 : état de compte sur CalDAV", () => {
  it("Basic : e-mail non vérifié refusé", async () => {
    const email = freshEmail();
    dbState.queue.push(dbUser(email, { emailVerifiedAt: null }));
    await expect(authenticateCalDAV(basicRequest(email, "ok", freshIp()))).resolves.toBeNull();
  });
  it("Basic : compte vérifié accepté", async () => {
    const email = freshEmail();
    dbState.queue.push(dbUser(email, { emailVerifiedAt: new Date() }));
    await expect(authenticateCalDAV(basicRequest(email, "ok", freshIp()))).resolves.toMatchObject({ id: "user-1" });
  });
  it("Basic : suspendu et changement forcé refusés", async () => {
    for (const extra of [{ suspendedAt: new Date() }, { mustResetPassword: true }]) {
      const email = freshEmail();
      dbState.queue.push(dbUser(email, extra));
      await expect(authenticateCalDAV(basicRequest(email, "ok", freshIp()))).resolves.toBeNull();
    }
  });
  it("Bearer : non vérifié, changement forcé et suspendu refusés", async () => {
    for (const extra of [{ emailVerifiedAt: null }, { mustResetPassword: true }, { suspendedAt: new Date() }]) {
      resolveApiKey.mockResolvedValue({ userId: "user-1", email: "a@b.c", scopes: ["calendars:read"] });
      dbState.queue.push(dbUser("a@b.c", extra));
      await expect(authenticateCalDAV(bearerRequest(freshIp()))).resolves.toBeNull();
    }
  });
  it("Bearer : compte sain accepté", async () => {
    resolveApiKey.mockResolvedValue({ userId: "user-1", email: "a@b.c", scopes: ["calendars:read"] });
    dbState.queue.push(dbUser("a@b.c", { emailVerifiedAt: new Date() }));
    await expect(authenticateCalDAV(bearerRequest(freshIp()))).resolves.toMatchObject({ id: "user-1" });
  });
});
