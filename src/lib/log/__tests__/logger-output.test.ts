import { describe, it, expect } from "vitest";
import pino from "pino";
import { buildLoggerOptions } from "@/lib/logger";

function capture() {
  const lines: string[] = [];
  const log = pino(buildLoggerOptions(), { write: (l: string) => void lines.push(l) } as unknown as pino.DestinationStream);
  return { log, lines };
}

describe("logger : sortie JSON structurée", () => {
  it("horodatage ISO, niveau en clair, aucun secret, aucune ligne forgée", () => {
    const { log, lines } = capture();
    log.info(
      { event: "audit", actor: "u1", action: "login_failed", password: "hunter2", headers: { authorization: "Bearer tokentokentoken" }, note: "a\n{\"level\":\"fatal\"}" },
      "msg\ninjecté Bearer abcdefgh12345 %s",
      "x\ry",
    );
    expect(lines).toHaveLength(1);
    const raw = lines[0];
    expect(raw.trimEnd().split("\n")).toHaveLength(1);
    const o = JSON.parse(raw);
    expect(o.level).toBe("info");
    expect(o.time).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(o.actor).toBe("u1");
    expect(raw).not.toContain("hunter2");
    expect(raw).not.toContain("tokentokentoken");
    expect(raw).not.toContain("abcdefgh12345");
    expect(o.note).toContain("\\n");
  });
});
