import { describe, it, expect } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { apiViewsCondition } from "../api-views";

describe("apiViewsCondition", () => {
  it("exclut les vues publiques et personnelles, borne aux types grid et kanban", () => {
    const { sql, params } = new PgDialect().sqlToQuery(apiViewsCondition("db1")!);
    expect(sql).toContain('"is_public" = $');
    expect(sql).toContain('"scope" = $');
    expect(params).toEqual(expect.arrayContaining(["db1", "shared", false, "grid", "kanban"]));
  });
});
