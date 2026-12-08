// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useFormatter: () => ({ dateTime: () => "1 déc." }),
}));
vi.mock("@/i18n/routing", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { NotificationsDropdown } from "../notifications-dropdown";

function notif(type: string, id: string) {
  return {
    id,
    type,
    title: `titre-${type}`,
    message: null,
    read: false,
    createdAt: new Date().toISOString(),
    documentId: null,
    documentTitle: null,
    spaceSlug: null,
    actor: null,
  };
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      json: async () => ({
        unreadCount: 3,
        notifications: [
          notif("automation", "1"),
          notif("meeting_room_cancelled", "2"),
          notif("type_futur_inconnu", "3"),
        ],
      }),
    })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("NotificationsDropdown", () => {
  it("opens_with_automation_room_and_unknown_types_without_crashing", async () => {
    render(<NotificationsDropdown />);
    await waitFor(() => expect(screen.getByText("3")).toBeTruthy());
    fireEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(screen.getByText("titre-automation")).toBeTruthy());
    expect(screen.getByText("titre-meeting_room_cancelled")).toBeTruthy();
    expect(screen.getByText("titre-type_futur_inconnu")).toBeTruthy();
  });
});
