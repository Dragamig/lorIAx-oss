import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

type HeaderRule = { source: string; headers: { key: string; value: string }[] };

function referrerFor(rules: HeaderRule[], source: string): string | undefined {
  // Les règles sont appliquées dans l'ordre : la dernière valeur d'une même clé l'emporte.
  const last = rules.filter((r) => r.source === source).flatMap((r) => r.headers).filter((h) => h.key === "Referrer-Policy").pop();
  return last?.value;
}

describe("Referrer-Policy des URL à jeton", () => {
  it("no-referrer sur chaque chemin à jeton, avec et sans préfixe locale", async () => {
    const rules = (await nextConfig.headers!()) as HeaderRule[];
    const loc = "/:locale(fr|en|es|de|ja|zh|br)";
    for (const p of ["/reset-password", "/verify-email", "/invite/:path*", "/share/:path*", "/public/:path*", "/f/:path*"]) {
      expect(referrerFor(rules, p), p).toBe("no-referrer");
      expect(referrerFor(rules, loc + p), loc + p).toBe("no-referrer");
    }
    expect(referrerFor(rules, "/api/public/:path*")).toBe("no-referrer");
    expect(referrerFor(rules, "/api/automations/hook/:path*")).toBe("no-referrer");
  });

  it("la règle générale garde strict-origin-when-cross-origin et précède les règles à jeton", async () => {
    const rules = (await nextConfig.headers!()) as HeaderRule[];
    const generalIdx = rules.findIndex((r) => r.source === "/(.*)");
    const tokenIdx = rules.findIndex((r) => r.source === "/reset-password");
    expect(rules[generalIdx].headers.find((h) => h.key === "Referrer-Policy")?.value).toBe("strict-origin-when-cross-origin");
    expect(tokenIdx).toBeGreaterThan(generalIdx);
  });
});
