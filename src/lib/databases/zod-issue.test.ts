import { describe, it, expect } from "vitest";
import { z } from "zod";
import { issueMessage } from "./zod-issue";

describe("issueMessage", () => {
  it("préfixe le message du chemin joint par des points", () => {
    const r = z.object({ cells: z.object({ a: z.string() }) }).safeParse({ cells: { a: 1 } });
    if (r.success) throw new Error("attendu");
    expect(issueMessage(r.error, "x")).toMatch(/^cells\.a : /);
  });
  it("sans chemin, message seul", () => {
    const r = z.string().safeParse(1);
    if (r.success) throw new Error("attendu");
    expect(issueMessage(r.error, "x")).not.toContain(" : ");
  });
});
