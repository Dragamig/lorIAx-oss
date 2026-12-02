// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { CinderOwl } from "../cinder-owl";

afterEach(cleanup);

describe("CinderOwl", () => {
  it("rend un svg decoratif aria-hidden", () => {
    const { container } = render(<CinderOwl />);
    expect(container.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  });
  it("propose trois tailles distinctes", () => {
    const widths = (["s", "m", "l"] as const).map((s) => {
      const { container, unmount } = render(<CinderOwl size={s} />);
      const w = container.querySelector("svg")!.getAttribute("width");
      unmount();
      return w;
    });
    expect(new Set(widths).size).toBe(3);
  });
  it("la variante tete recadre le viewBox et reste aria-hidden", () => {
    const { container } = render(<CinderOwl size="s" variant="head" />);
    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("viewBox")).not.toBe("0 0 1024 1024");
    expect(svg.getAttribute("data-variant")).toBe("head");
  });
});
