/** Utilitaires communs aux tests de schéma de la tranche 2 (ASVS V2.2.1, V15.3.3). */
import { vi } from "vitest";
import { NextRequest } from "next/server";

export function chain(rows: unknown[] = []) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    then: (r: (v: unknown[]) => void, j?: (e: unknown) => void) => Promise.resolve(rows).then(r, j),
  };
  for (const m of [
    "from", "where", "set", "values", "limit", "returning", "innerJoin", "leftJoin",
    "orderBy", "groupBy", "onConflictDoUpdate", "onConflictDoNothing", "offset",
  ]) {
    self[m] = vi.fn(() => self);
  }
  return self;
}

export function dbMock(rows: unknown[] = []) {
  return {
    select: vi.fn(() => chain(rows)),
    insert: vi.fn(() => chain(rows)),
    update: vi.fn(() => chain(rows)),
    delete: vi.fn(() => chain(rows)),
    execute: vi.fn(async () => rows),
    transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(dbMock(rows))),
  };
}

export const UID = "33333333-3333-4333-8333-333333333333";
export const UID2 = "44444444-4444-4444-8444-444444444444";

export function req(url: string, method: string, body: unknown) {
  return new NextRequest(`http://localhost${url}`, {
    method,
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}
