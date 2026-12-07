import { describe, it, expect } from "vitest";
import fr from "../../../messages/fr.json";
import en from "../../../messages/en.json";
import de from "../../../messages/de.json";
import es from "../../../messages/es.json";
import ja from "../../../messages/ja.json";
import zh from "../../../messages/zh.json";
import br from "../../../messages/br.json";

const locales = { fr, en, de, es, ja, zh, br } as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("file d'envoi de la médiathèque : clé rate_limited (relecture thème 1)", () => {
  for (const [name, m] of Object.entries(locales)) {
    it(`${name} : library.upload.errors.rate_limited présent`, () => {
      const v = m.library.upload.errors.rate_limited;
      expect(typeof v).toBe("string");
      expect(v.length).toBeGreaterThan(5);
    });
  }
});
