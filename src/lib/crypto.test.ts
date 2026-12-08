import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createCipheriv, randomBytes } from "crypto";
import { encrypt, decrypt, needsReencrypt, hmacCandidates, getWriteFormat, assertWriteFormatV1 } from "./crypto";
import { isEncrypted, isEncryptedV1, isLegacyEncrypted, secretContext } from "./crypto-format";

const CTX = "t.col:1";

const KEY = Buffer.alloc(32, 1);
const OLD = Buffer.alloc(32, 2);

/** Ancien format : IV de 16 octets, sans préfixe. */
function legacyEncrypt(plain: string, key: Buffer): string {
  const iv = randomBytes(16);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const enc = c.update(plain, "utf8", "hex") + c.final("hex");
  return `${iv.toString("hex")}:${c.getAuthTag().toString("hex")}:${enc}`;
}

beforeEach(() => {
  process.env.ENCRYPTION_WRITE_FORMAT = "v1";
  process.env.ENCRYPTION_KEY = KEY.toString("base64");
  delete process.env.ENCRYPTION_KEYS_PREVIOUS;
});
afterEach(() => {
  delete process.env.ENCRYPTION_KEYS_PREVIOUS;
  delete process.env.ENCRYPTION_WRITE_FORMAT;
});

describe("crypto v1", () => {
  it("chiffre au format v1 avec IV de 12 octets et étiquette de 16 octets", () => {
    const out = encrypt("secret", CTX);
    const [v, iv, tag] = out.split(":");
    expect(v).toBe("v1");
    expect(iv).toHaveLength(24);
    expect(tag).toHaveLength(32);
    expect(isEncryptedV1(out)).toBe(true);
    expect(decrypt(out, CTX)).toBe("secret");
  });

  it("IV aléatoire : deux chiffrements du même clair diffèrent", () => {
    expect(encrypt("x", CTX)).not.toBe(encrypt("x", CTX));
  });

  it("round-trip UTF-8 et chaîne vide", () => {
    expect(decrypt(encrypt("é€ 日本", CTX), CTX)).toBe("é€ 日本");
    expect(decrypt(encrypt("", CTX), CTX)).toBe("");
  });

  it("lit l'ancien format (IV 16 octets) et le signale à ré-écrire", () => {
    const legacy = legacyEncrypt("ancien", KEY);
    expect(isLegacyEncrypted(legacy)).toBe(true);
    expect(needsReencrypt(legacy)).toBe(true);
    expect(needsReencrypt(encrypt("a", CTX))).toBe(false);
    expect(decrypt(legacy, CTX)).toBe("ancien");
  });

  it("refuse une étiquette altérée (v1 et ancien format)", () => {
    const flip = (s: string) => (s[0] === "0" ? "1" : "0") + s.slice(1);
    const v1 = encrypt("secret", CTX).split(":");
    expect(() => decrypt(`v1:${v1[1]}:${flip(v1[2])}:${v1[3]}`, CTX)).toThrow();
    const l = legacyEncrypt("secret", KEY).split(":");
    expect(() => decrypt(`${l[0]}:${flip(l[1])}:${l[2]}`, CTX)).toThrow();
  });

  it("refuse un chiffré altéré, une étiquette tronquée et un format inconnu", () => {
    const [v, iv, tag, ct] = encrypt("secret", CTX).split(":");
    const altered = (ct[0] === "0" ? "1" : "0") + ct.slice(1);
    expect(() => decrypt(`${v}:${iv}:${tag}:${altered}`, CTX)).toThrow();
    expect(() => decrypt(`${v}:${iv}:${tag.slice(0, 16)}:${ct}`, CTX)).toThrow();
    expect(() => decrypt("v2:aa:bb:cc", CTX)).toThrow();
    expect(() => decrypt("n'importe quoi", CTX)).toThrow();
    expect(() => decrypt("", CTX)).toThrow();
  });

  it("refuse une mauvaise clé", () => {
    const out = encrypt("secret", CTX);
    process.env.ENCRYPTION_KEY = OLD.toString("base64");
    expect(() => decrypt(out, CTX)).toThrow();
  });

  it("rotation : lit avec ENCRYPTION_KEYS_PREVIOUS, chiffre avec la clé courante", () => {
    const old = legacyEncrypt("avant", OLD);
    process.env.ENCRYPTION_KEYS_PREVIOUS = ` ${OLD.toString("base64")} `;
    expect(decrypt(old, CTX)).toBe("avant");
    process.env.ENCRYPTION_KEYS_PREVIOUS = "";
    expect(() => decrypt(old, CTX)).toThrow();
  });

  it("exige une clé de 32 octets", () => {
    process.env.ENCRYPTION_KEY = Buffer.alloc(16).toString("base64");
    expect(() => encrypt("x", CTX)).toThrow(/32 octets/);
    delete process.env.ENCRYPTION_KEY;
    expect(() => encrypt("x", CTX)).toThrow(/ENCRYPTION_KEY/);
  });

  it("isEncrypted reconnaît les deux formats et pas le clair", () => {
    expect(isEncrypted(encrypt("a", CTX))).toBe(true);
    expect(isEncrypted(legacyEncrypt("a", KEY))).toBe(true);
    expect(isEncrypted("motdepasse")).toBe(false);
    expect(isEncrypted(undefined)).toBe(false);
  });
});

describe("decryptIfEncrypted (item 30)", () => {
  it("rend un secret en clair tel quel et déchiffre v1 et l'ancien format", async () => {
    const { decryptIfEncrypted } = await import("./crypto");
    expect(decryptIfEncrypted("secret-en-clair", CTX)).toBe("secret-en-clair");
    expect(decryptIfEncrypted(encrypt("abc", CTX), CTX)).toBe("abc");
    expect(decryptIfEncrypted(legacyEncrypt("def", KEY), CTX)).toBe("def");
  });
});

describe("I3 : donnée associée (AAD) de contexte", () => {
  it("refuse un chiffré copié sous un autre contexte (colonne ou ligne)", () => {
    const ctxA = secretContext("mfa_factors", "secret_encrypted", "factor-a");
    const ctxB = secretContext("mfa_factors", "secret_encrypted", "factor-b");
    const out = encrypt("graine-totp", ctxA);
    expect(decrypt(out, ctxA)).toBe("graine-totp");
    expect(() => decrypt(out, ctxB)).toThrow(/Format de données chiffrées invalide/);
    expect(() => decrypt(out, secretContext("mail_accounts", "password_enc", "factor-a"))).toThrow();
    expect(() => decrypt(out, secretContext("mfa_factors", "secret_encrypted"))).toThrow();
  });

  it("le contexte est obligatoire à l'écriture et à la lecture", () => {
    expect(() => encrypt("x", "")).toThrow(/Contexte/);
    expect(() => decrypt(encrypt("x", CTX), "")).toThrow(/Contexte/);
  });

  it("l'ancien format reste lisible sans AAD, quel que soit le contexte", () => {
    const legacy = legacyEncrypt("ancien", KEY);
    expect(decrypt(legacy, "autre.contexte:9")).toBe("ancien");
  });

  it("secretContext et settingSecretContext fabriquent des contextes distincts", () => {
    expect(secretContext("t", "c")).toBe("t.c");
    expect(secretContext("t", "c", "1")).toBe("t.c:1");
    expect(secretContext("t", "c", "1")).not.toBe(secretContext("t", "c", "2"));
  });
});

describe("I1 : format d'écriture (déploiement en deux temps)", () => {
  it("par défaut (legacy) : écrit l'ancien format, illisible par v1 seul mais relu par decrypt", () => {
    delete process.env.ENCRYPTION_WRITE_FORMAT;
    expect(getWriteFormat()).toBe("legacy");
    const out = encrypt("secret", CTX);
    expect(isLegacyEncrypted(out)).toBe(true);
    expect(isEncryptedV1(out)).toBe(false);
    expect(out.split(":")[0]).toHaveLength(32);
    expect(decrypt(out, CTX)).toBe("secret");
    // ancien format : sans AAD, le contexte n'est pas lié
    expect(decrypt(out, "ailleurs")).toBe("secret");
  });

  it("une valeur inconnue de ENCRYPTION_WRITE_FORMAT retombe sur legacy", () => {
    process.env.ENCRYPTION_WRITE_FORMAT = "v2";
    expect(getWriteFormat()).toBe("legacy");
  });

  it("ENCRYPTION_WRITE_FORMAT=v1 : écrit v1 (IV de 12 octets)", () => {
    process.env.ENCRYPTION_WRITE_FORMAT = "v1";
    expect(getWriteFormat()).toBe("v1");
    const out = encrypt("secret", CTX);
    expect(isEncryptedV1(out)).toBe(true);
    expect(decrypt(out, CTX)).toBe("secret");
  });

  it("les deux modes lisent les deux formats", () => {
    process.env.ENCRYPTION_WRITE_FORMAT = "v1";
    const v1 = encrypt("a", CTX);
    delete process.env.ENCRYPTION_WRITE_FORMAT;
    const legacy = encrypt("b", CTX);
    for (const mode of [undefined, "v1"]) {
      if (mode) process.env.ENCRYPTION_WRITE_FORMAT = mode;
      else delete process.env.ENCRYPTION_WRITE_FORMAT;
      expect(decrypt(v1, CTX)).toBe("a");
      expect(decrypt(legacy, CTX)).toBe("b");
    }
  });

  it("les scripts de re-chiffrement refusent de tourner hors mode v1, avec un message clair", () => {
    delete process.env.ENCRYPTION_WRITE_FORMAT;
    expect(() => assertWriteFormatV1("reencrypt-secrets.ts")).toThrow(/ENCRYPTION_WRITE_FORMAT/);
    expect(() => assertWriteFormatV1("reencrypt-secrets.ts")).toThrow(/reencrypt-secrets\.ts refuse de tourner/);
    process.env.ENCRYPTION_WRITE_FORMAT = "v1";
    expect(() => assertWriteFormatV1("reencrypt-secrets.ts")).not.toThrow();
  });
});

describe("I4 : HMAC sous la clé de chiffrement, rotation comprise", () => {
  it("lève sans ENCRYPTION_KEY, jamais de clé vide", () => {
    delete process.env.ENCRYPTION_KEY;
    expect(() => hmacCandidates("m")).toThrow(/ENCRYPTION_KEY/);
  });

  it("renvoie d'abord le haché sous la clé courante, puis ceux des clés précédentes", () => {
    const solo = hmacCandidates("m");
    expect(solo).toHaveLength(1);
    process.env.ENCRYPTION_KEYS_PREVIOUS = OLD.toString("base64");
    const [cur, prev] = hmacCandidates("m");
    expect(cur).toBe(solo[0]);
    expect(prev).not.toBe(cur);
    process.env.ENCRYPTION_KEY = OLD.toString("base64");
    process.env.ENCRYPTION_KEYS_PREVIOUS = KEY.toString("base64");
    expect(hmacCandidates("m")).toEqual([prev, cur]);
  });
});
