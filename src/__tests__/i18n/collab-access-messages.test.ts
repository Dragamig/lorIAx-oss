import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const LOCALES = ["fr", "en", "es", "de", "ja", "zh", "br"];

describe("messages de perte d'accès collaboratif", () => {
  it.each(LOCALES)("%s définit readOnlyDowngraded et accessLost", (locale) => {
    const file = path.join(process.cwd(), "messages", `${locale}.json`);
    const json = JSON.parse(fs.readFileSync(file, "utf8")) as { document: { toasts: Record<string, string> } };
    expect(json.document.toasts.readOnlyDowngraded).toBeTruthy();
    expect(json.document.toasts.accessLost).toBeTruthy();
  });
});
