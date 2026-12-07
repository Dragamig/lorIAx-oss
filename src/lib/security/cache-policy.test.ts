import { describe, it, expect } from "vitest";
import { applyApiNoStore, applyPageNoStore, selfCachesApiPath } from "./cache-policy";

const res = (h: Record<string, string> = {}) => ({ headers: new Headers(h) });

describe("cache-policy", () => {
  it("pose no-store sur une route d'API ordinaire", () => {
    expect(applyApiNoStore(res(), "/api/spaces").headers.get("Cache-Control")).toBe("no-store");
    expect(applyApiNoStore(res(), "/api/v1/documents").headers.get("Cache-Control")).toBe("no-store");
    expect(applyApiNoStore(res(), "/api/auth/session").headers.get("Cache-Control")).toBe("no-store");
  });
  it("laisse les ressources à cache voulu", () => {
    const id = "123e4567-e89b-42d3-a456-426614174000";
    for (const p of [`/api/media/${id}`, `/api/media/${id}/thumbnail`, "/api/attachments/k/f.png", "/api/user/avatar", "/api/images/proxy"]) {
      expect(selfCachesApiPath(p)).toBe(true);
      expect(applyApiNoStore(res(), p).headers.get("Cache-Control")).toBeNull();
    }
  });
  it("ne confond pas /api/media (liste) ni /api/media/<id>/signed avec la lecture d'un média", () => {
    const id = "123e4567-e89b-42d3-a456-426614174000";
    expect(selfCachesApiPath("/api/media")).toBe(false);
    expect(selfCachesApiPath("/api/media/folders")).toBe(false);
    expect(selfCachesApiPath(`/api/media/${id}/signed`)).toBe(false);
    expect(selfCachesApiPath("/api/mediafoo")).toBe(false);
  });
  it("n'écrase pas un en-tête existant", () => {
    expect(applyApiNoStore(res({ "Cache-Control": "private, no-store" }), "/api/x").headers.get("Cache-Control")).toBe(
      "private, no-store",
    );
  });
  it("pages authentifiées : private, no-store", () => {
    expect(applyPageNoStore(res()).headers.get("Cache-Control")).toBe("private, no-store");
  });
});
