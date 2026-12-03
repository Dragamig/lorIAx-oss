// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { Hint } from "./hint";

afterEach(cleanup);

describe("Hint", () => {
  it("rend l'info-bulle dans document.body, hors des conteneurs qui rognent", () => {
    const { container } = render(
      <div style={{ overflow: "hidden" }}>
        <Hint label="Explication">
          <button type="button">Aide</button>
        </Hint>
      </div>,
    );
    fireEvent.focus(screen.getByRole("button", { name: "Aide" }).parentElement as HTMLElement);
    const tip = screen.getByText("Explication");
    expect(tip.getAttribute("role")).toBe("tooltip");
    expect(container.contains(tip)).toBe(false);
    expect(document.body.contains(tip)).toBe(true);
    expect(tip.className).toContain("fixed");
  });

  it("garde le lien aria-describedby entre le bouton et l'info-bulle ouverte", () => {
    render(
      <Hint label="Explication">
        <button type="button">Aide</button>
      </Hint>,
    );
    const btn = screen.getByRole("button", { name: "Aide" });
    fireEvent.focus(btn.parentElement as HTMLElement);
    expect(document.getElementById(btn.getAttribute("aria-describedby") as string)?.textContent).toBe("Explication");
  });
});
