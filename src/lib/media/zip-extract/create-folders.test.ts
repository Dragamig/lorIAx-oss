import { describe, expect, it, vi } from "vitest";

import { createFolderTree, FolderCreateError } from "./create-folders";

type Folder = { id: string; name: string; parentId: string | null };

/** Faux serveur de dossiers : 409 sur doublon (parent, nom), GET liste tout. */
function fakeServer(preexisting: Folder[] = [], opts: { status?: number; reject?: boolean } = {}) {
  const folders = [...preexisting];
  let n = 0;
  const calls: { method: string; body?: { name: string; parentId: string | null } }[] = [];
  const fetchFn = vi.fn(async (_url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, body });
    if (opts.reject) throw new TypeError("offline");
    if (method === "GET") return new Response(JSON.stringify({ folders }), { status: 200 });
    if (opts.status) return new Response("{}", { status: opts.status });
    if (folders.some((f) => f.parentId === body.parentId && f.name.toLowerCase() === body.name.toLowerCase())) {
      return new Response("{}", { status: 409 });
    }
    const folder = { id: `f${++n}`, name: body.name, parentId: body.parentId };
    folders.push(folder);
    return new Response(JSON.stringify({ folder }), { status: 201 });
  });
  return { fetchFn: fetchFn as unknown as typeof fetch, calls, folders };
}

describe("createFolderTree", () => {
  it("crée la racine puis les sous-dossiers, parent d'abord, un POST chacun, séquentiel", async () => {
    const s = fakeServer();
    const r = await createFolderTree({ parentId: "p0", rootName: "photos" }, [["a"], ["a", "b"], ["c"]], { fetch: s.fetchFn });
    const posts = s.calls.filter((c) => c.method === "POST");
    expect(posts.map((c) => c.body)).toEqual([
      { name: "photos", parentId: "p0" },
      { name: "a", parentId: "f1" },
      { name: "b", parentId: "f2" },
      { name: "c", parentId: "f1" },
    ]);
    expect(r.rootId).toBe("f1");
    expect(r.rootName).toBe("photos");
    expect(r.byPath.get("")).toBe("f1");
    expect(r.byPath.get("a/b")).toBe("f3");
    expect(r.byPath.get("c")).toBe("f4");
  });

  it("409 sur la racine : retente avec le suffixe (2) puis (3)", async () => {
    const s = fakeServer([
      { id: "x1", name: "photos", parentId: null },
      { id: "x2", name: "photos (2)", parentId: null },
    ]);
    const r = await createFolderTree({ parentId: null, rootName: "photos" }, [], { fetch: s.fetchFn });
    expect(r.rootName).toBe("photos (3)");
    expect(s.calls.filter((c) => c.method === "POST").map((c) => c.body?.name)).toEqual(["photos", "photos (2)", "photos (3)"]);
  });

  it("409 sur un sous-dossier : réutilise l'existant via GET /api/media/folders", async () => {
    // Le serveur répond 409 pour "a" sous la racine créée : il existe déjà côté serveur.
    const s = fakeServer();
    const real = s.fetchFn as unknown as (url: string, init?: RequestInit) => Promise<Response>;
    const wrapped = vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      if (init?.method === "POST" && body.name === "a") {
        s.folders.push({ id: "old-a", name: "a", parentId: body.parentId });
        return new Response("{}", { status: 409 });
      }
      return real(url, init);
    });
    const r = await createFolderTree({ parentId: null, rootName: "r" }, [["a"]], { fetch: wrapped as unknown as typeof fetch });
    expect(r.byPath.get("a")).toBe("old-a");
    expect(s.calls.some((c) => c.method === "GET")).toBe(true);
  });

  it("403 lève forbidden", async () => {
    const s = fakeServer([], { status: 403 });
    await expect(createFolderTree({ parentId: null, rootName: "r" }, [], { fetch: s.fetchFn })).rejects.toMatchObject({
      name: "FolderCreateError",
      kind: "forbidden",
    });
  });

  it("5xx lève server", async () => {
    const s = fakeServer([], { status: 500 });
    await expect(createFolderTree({ parentId: null, rootName: "r" }, [], { fetch: s.fetchFn })).rejects.toMatchObject({ kind: "server" });
  });

  it("réseau coupé lève network", async () => {
    const s = fakeServer([], { reject: true });
    const p = createFolderTree({ parentId: null, rootName: "r" }, [], { fetch: s.fetchFn });
    await expect(p).rejects.toBeInstanceOf(FolderCreateError);
    await expect(p).rejects.toMatchObject({ kind: "network" });
  });

  it("annulation par signal : rien n'est créé", async () => {
    const s = fakeServer();
    const c = new AbortController();
    c.abort();
    await expect(
      createFolderTree({ parentId: null, rootName: "r" }, [["a"]], { fetch: s.fetchFn, signal: c.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(s.calls).toHaveLength(0);
  });
});

describe("createFolderTree : progression et reprise", () => {
  it("remonte la racine et les chemins au fil de l'eau, même en cas d'échec", async () => {
    const s = fakeServer();
    const seen: { rootId: string; keys: string[] }[] = [];
    let n = 0;
    const flaky = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST" && ++n === 3) throw new TypeError("offline");
      return (s.fetchFn as unknown as typeof fetch)(url, init);
    }) as unknown as typeof fetch;
    await expect(
      createFolderTree({ parentId: null, rootName: "z" }, [["a"], ["b"]], {
        fetch: flaky,
        onProgress: (p) => seen.push({ rootId: p.rootId, keys: [...p.byPath.keys()] }),
      }),
    ).rejects.toBeInstanceOf(FolderCreateError);
    expect(seen.at(-1)).toEqual({ rootId: "f1", keys: ["", "a"] });
  });

  it("reprend un arbre existant sans recréer la racine", async () => {
    const s = fakeServer([{ id: "r", name: "z", parentId: null }]);
    const r = await createFolderTree({ parentId: null, rootName: "z" }, [["a"]], {
      fetch: s.fetchFn,
      resume: { rootId: "r", rootName: "z", byPath: new Map([["", "r"]]) },
    });
    expect(r.rootName).toBe("z");
    expect(r.byPath.get("a")).toBeDefined();
    expect(s.calls.filter((c) => c.method === "POST").map((c) => c.body)).toEqual([{ name: "a", parentId: "r" }]);
  });
});
