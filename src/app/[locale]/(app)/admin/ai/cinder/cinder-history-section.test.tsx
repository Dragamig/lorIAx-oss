// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import fr from "../../../../../../../messages/fr.json";
import { CinderHistorySection } from "./cinder-history-section";

afterEach(cleanup);

function renderReady(days: string, onChange = vi.fn()) {
  render(
    <NextIntlClientProvider locale="fr" messages={fr}>
      <CinderHistorySection status="ready" days={days} onChange={onChange} />
    </NextIntlClientProvider>,
  );
  return onChange;
}

describe("CinderHistorySection", () => {
  it("rend le titre, le champ, l'unité et les bornes reliées au champ", () => {
    renderReady("30");
    expect(screen.getByText("Historique de Cinder")).toBeTruthy();
    const input = screen.getByLabelText("Délai de purge") as HTMLInputElement;
    expect(input.type).toBe("number");
    expect(input.min).toBe("7");
    expect(input.max).toBe("365");
    expect(input.step).toBe("1");
    expect(input.value).toBe("30");
    expect(screen.getByText("jours")).toBeTruthy();
    const range = screen.getByText("min 7, max 365");
    expect(input.getAttribute("aria-describedby")).toContain(range.id);
    expect(input.getAttribute("aria-invalid")).toBe("false");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("taper 45 appelle onChange avec la chaîne", () => {
    const onChange = renderReady("30");
    fireEvent.change(screen.getByLabelText("Délai de purge"), { target: { value: "45" } });
    expect(onChange).toHaveBeenCalledWith("45");
  });

  it.each(["6", "366", "30.5", ""])("valeur %j : invalide, alerte annoncée", (v) => {
    renderReady(v);
    const input = screen.getByLabelText("Délai de purge");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toBe("Entier entre 7 et 365.");
    expect(input.getAttribute("aria-describedby")).toContain(screen.getByRole("alert").id);
  });

  it("état d'erreur : message, Réessayer appelle onRetry, aucun champ", () => {
    const onRetry = vi.fn();
    render(
      <NextIntlClientProvider locale="fr" messages={fr}>
        <CinderHistorySection status="error" message="Lecture impossible" onRetry={onRetry} />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText("Lecture impossible")).toBeTruthy();
    expect(screen.queryByRole("spinbutton")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("état de chargement : région occupée annoncée, aucun champ", () => {
    render(
      <NextIntlClientProvider locale="fr" messages={fr}>
        <CinderHistorySection status="loading" />
      </NextIntlClientProvider>,
    );
    const region = screen.getByTestId("cinder-history-loading");
    expect(region.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByText("Lecture du délai de purge en cours")).toBeTruthy();
    expect(screen.queryByRole("spinbutton")).toBeNull();
  });

  it("Réessayer en cours de relecture : désactivé, occupé, sans second appel", () => {
    const onRetry = vi.fn();
    render(
      <NextIntlClientProvider locale="fr" messages={fr}>
        <CinderHistorySection status="error" message="Lecture impossible" onRetry={onRetry} retrying />
      </NextIntlClientProvider>,
    );
    const btn = screen.getByRole("button", { name: "Réessayer" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(btn);
    expect(onRetry).not.toHaveBeenCalled();
  });
});
