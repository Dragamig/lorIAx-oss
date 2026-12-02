import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

describe("redirects() de next.config", () => {
  it("/admin/ai/settings redirige vers /admin/ai/cinder, sans et avec locale, non permanent", async () => {
    const rules = await nextConfig.redirects!();
    const plain = rules.find((r) => r.source === "/admin/ai/settings");
    expect(plain).toMatchObject({ destination: "/admin/ai/cinder", permanent: false });
    const localized = rules.find((r) => r.source === "/:locale(fr|en|es|de|ja|zh|br)/admin/ai/settings");
    expect(localized).toMatchObject({ destination: "/:locale/admin/ai/cinder", permanent: false });
  });

  it("aucune boucle : aucune destination ne retombe sur une source", async () => {
    const rules = await nextConfig.redirects!();
    const sources = new Set(rules.map((r) => r.source));
    for (const r of rules) expect(sources.has(r.destination), r.source).toBe(false);
  });
});
