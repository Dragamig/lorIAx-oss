import { describe, expect, it } from "vitest";
import { buildPageContext } from "../page-context";

describe("buildPageContext", () => {
  it("assemble la route et le titre", () => {
    expect(buildPageContext("/bases/abc", "Demandes de collection")).toBe("/bases/abc (Demandes de collection)");
  });
  it("titre vide : route seule", () => {
    expect(buildPageContext("/bases/abc", "")).toBe("/bases/abc");
  });
  it("route vide : chaine vide", () => {
    expect(buildPageContext("", "Titre")).toBe("");
  });
  it("remplace controles et retours a la ligne par une espace", () => {
    expect(buildPageContext("/x", "a\nb\u0000c\r\nd")).toBe("/x (a b c d)");
  });
  it("plafonne a 300 caracteres", () => {
    expect(buildPageContext("/x", "a".repeat(500)).length).toBe(300);
  });
  it("entree non chaine : chaine vide", () => {
    expect(buildPageContext(undefined as unknown as string, "t")).toBe("");
    expect(buildPageContext(42 as unknown as string, 7 as unknown as string)).toBe("");
  });
});
