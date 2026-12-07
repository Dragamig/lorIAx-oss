import { describe, expect, it } from "vitest";
import { createTypingThrottle, isFinalWsClose, reconnectDelayMs } from "./ws-client";

describe("ws-client", () => {
  it("limite typing à un envoi par intervalle et par canal", () => {
    let t = 0;
    const ok = createTypingThrottle(() => t, 2500);
    let sent = 0;
    for (let i = 0; i < 200; i++) {
      t = i * 100; // 200 frappes en 20 s
      if (ok("a")) sent++;
    }
    expect(sent).toBeLessThanOrEqual(8);
    expect(ok("b")).toBe(true);
  });

  it("recule exponentiellement avec plafond", () => {
    expect(reconnectDelayMs(0)).toBe(1000);
    expect(reconnectDelayMs(3)).toBe(8000);
    expect(reconnectDelayMs(20)).toBe(30_000);
  });

  it("distingue les fermetures définitives", () => {
    expect(isFinalWsClose(4401)).toBe(true);
    expect(isFinalWsClose(4003)).toBe(true);
    expect(isFinalWsClose(4429)).toBe(false);
    expect(isFinalWsClose(1006)).toBe(false);
  });
});

import { shouldRetryAuthClose as _shouldRetryAuthClose } from "./ws-client";
import { describe as _d, expect as _e, it as _i } from "vitest";
_d("shouldRetryAuthClose", () => {
  _i("une seule nouvelle tentative sur un 4003 non authentifié", () => {
    _e(_shouldRetryAuthClose(4003, false, false)).toBe(true);
    _e(_shouldRetryAuthClose(4003, false, true)).toBe(false);
    _e(_shouldRetryAuthClose(4003, true, false)).toBe(false);
    _e(_shouldRetryAuthClose(1006, false, false)).toBe(false);
  });
});
