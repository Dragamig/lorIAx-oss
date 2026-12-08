import { describe, expect, it } from "vitest";
import { validateSvg } from "./validate-upload";

const wrap = (inner: string) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${inner}</svg>`);

describe("validateSvg, liste blanche", () => {
  it("accepte un SVG légitime", () => {
    const ok = wrap(
      `<defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs>` +
        `<style>.a{fill:url(#g)}</style><g transform="scale(1)"><path d="M0 0L5 5" fill="url(#g)"/><use href="#p"/></g>`,
    );
    expect(validateSvg(wrap(`<rect width="5" height="5" fill="red"/>`)).ok).toBe(true);
    expect(validateSvg(ok).ok).toBe(true);
  });

  it("refuse <a href=javascript:>", () => {
    expect(validateSvg(wrap(`<a href="javascript:alert(1)"><rect width="5" height="5"/></a>`)).ok).toBe(false);
  });

  it("refuse <use href=data:>", () => {
    expect(validateSvg(wrap(`<use href="data:image/svg+xml;base64,AAAA"/>`)).ok).toBe(false);
  });

  it("refuse <style>@import", () => {
    expect(validateSvg(wrap(`<style>@import url(https://evil.example/x.css);</style>`)).ok).toBe(false);
  });

  it("refuse script, foreignObject, gestionnaire on* et référence externe", () => {
    expect(validateSvg(wrap(`<script>alert(1)</script>`)).ok).toBe(false);
    expect(validateSvg(wrap(`<foreignObject><div/></foreignObject>`)).ok).toBe(false);
    expect(validateSvg(wrap(`<rect onload="x()" width="1" height="1"/>`)).ok).toBe(false);
    expect(validateSvg(wrap(`<image href="https://evil.example/t.png"/>`)).ok).toBe(false);
    expect(validateSvg(wrap(`<animate attributeName="href" values="javascript:alert(1)"/>`)).ok).toBe(false);
  });

  it("accepte une image raster intégrée en data:image base64", () => {
    expect(validateSvg(wrap(`<image href="data:image/png;base64,iVBORw0KGgo="/>`)).ok).toBe(true);
  });

  it("refuse un DOCTYPE et une entité déclarée (contournement par développement XML)", () => {
    const entity = Buffer.from(
      `<!DOCTYPE svg [<!ENTITY x "<script xmlns='http://www.w3.org/2000/svg'>alert(1)</script>">]><svg xmlns="http://www.w3.org/2000/svg">&x;</svg>`,
    );
    expect(validateSvg(entity).ok).toBe(false);
    expect(validateSvg(Buffer.from(`<!DOCTYPE svg><svg xmlns="http://www.w3.org/2000/svg"/>`)).ok).toBe(false);
    expect(validateSvg(Buffer.from(`<!ENTITY x "y"><svg xmlns="http://www.w3.org/2000/svg"/>`)).ok).toBe(false);
  });

  it("refuse les échappements CSS qui masquent url() et @import", () => {
    expect(validateSvg(wrap(`<rect style="fill:u\\72l(http://evil/x)"/>`)).ok).toBe(false);
    expect(validateSvg(wrap(`<style>@\\69mport "http://evil/x.css";</style>`)).ok).toBe(false);
  });
});
