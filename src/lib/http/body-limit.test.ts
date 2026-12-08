import { describe, expect, it } from "vitest";
import { rejectOversizedBody, BODY_MARGIN_BYTES } from "./body-limit";

const req = (headers: Record<string, string>) =>
  new Request("http://x/api", { method: "POST", headers });

describe("rejectOversizedBody", () => {
  it("refuse en 413 quand Content-Length est absent", async () => {
    const res = rejectOversizedBody(req({}), 1000);
    expect(res?.status).toBe(413);
  });
  it("refuse une valeur non numérique ou négative", () => {
    expect(rejectOversizedBody(req({ "content-length": "abc" }), 1000)?.status).toBe(413);
    expect(rejectOversizedBody(req({ "content-length": "-5" }), 1000)?.status).toBe(413);
  });
  it("refuse au-dessus du plafond plus la marge", () => {
    const over = String(1000 + BODY_MARGIN_BYTES + 1);
    expect(rejectOversizedBody(req({ "content-length": over }), 1000)?.status).toBe(413);
  });
  it("accepte jusqu'au plafond plus la marge", () => {
    const ok = String(1000 + BODY_MARGIN_BYTES);
    expect(rejectOversizedBody(req({ "content-length": ok }), 1000)).toBeNull();
    expect(rejectOversizedBody(req({ "content-length": "10" }), 1000)).toBeNull();
  });
});
