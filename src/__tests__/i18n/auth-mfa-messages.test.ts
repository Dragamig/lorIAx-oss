import { describe, it, expect } from "vitest";
import fr from "../../../messages/fr.json";
import en from "../../../messages/en.json";
import de from "../../../messages/de.json";
import es from "../../../messages/es.json";
import br from "../../../messages/br.json";
import ja from "../../../messages/ja.json";
import zh from "../../../messages/zh.json";

const locales = { fr, en, de, es, br, ja, zh } as Record<string, { auth: { mfa: Record<string, string> } }>;

describe("auth.mfa dans les 7 locales", () => {
  const ref = Object.keys(fr.auth.mfa).sort();
  for (const [l, m] of Object.entries(locales)) {
    it(`${l} : mêmes clés, aucune valeur vide, aucun tiret cadratin`, () => {
      expect(Object.keys(m.auth.mfa).sort()).toEqual(ref);
      for (const v of Object.values(m.auth.mfa)) {
        expect(v.length).toBeGreaterThan(0);
        expect(v).not.toMatch(/[—–]/);
      }
    });
  }
});
