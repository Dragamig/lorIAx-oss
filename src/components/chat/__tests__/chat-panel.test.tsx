// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";

vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1" } } }) }));
vi.mock("next-intl", () => ({ useTranslations: () => (k: string) => k }));
vi.mock("@/hooks/use-chat-ws", () => ({
  useChatWs: () => ({ connected: true, sendMessage: vi.fn(), sendTyping: vi.fn(), markRead: vi.fn() }),
}));
vi.mock("../channel-list", () => ({ ChannelList: () => <div data-testid="channels" /> }));
vi.mock("../message-list", () => ({ MessageList: () => <div /> }));
vi.mock("../message-input", () => ({ MessageInput: () => <div /> }));
vi.mock("../pour-dialog", () => ({ PourDialog: () => null }));

import { ChatPanel } from "../chat-panel";
import { CLOSE_CHAT_PANEL_EVENT, CLOSE_CINDER_PANEL_EVENT } from "@/lib/panel-events";

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("ChatPanel et Cinder", () => {
  it("se ferme sur la demande de Cinder, sans réémettre", () => {
    localStorage.setItem("chat-panel-open", "true");
    const onCinder = vi.fn();
    window.addEventListener(CLOSE_CINDER_PANEL_EVENT, onCinder);
    const { queryByTestId } = render(<ChatPanel />);
    expect(queryByTestId("channels")).not.toBeNull();
    act(() => {
      window.dispatchEvent(new CustomEvent(CLOSE_CHAT_PANEL_EVENT));
    });
    expect(queryByTestId("channels")).toBeNull();
    expect(localStorage.getItem("chat-panel-open")).toBe("false");
    expect(onCinder).not.toHaveBeenCalled();
    window.removeEventListener(CLOSE_CINDER_PANEL_EVENT, onCinder);
  });

  it("demande la fermeture de Cinder à l'ouverture seulement", () => {
    const onCinder = vi.fn();
    window.addEventListener(CLOSE_CINDER_PANEL_EVENT, onCinder);
    const { queryByTestId } = render(<ChatPanel />);
    expect(onCinder).not.toHaveBeenCalled();
    act(() => {
      window.dispatchEvent(new CustomEvent("loriax:toggle-chat-panel"));
    });
    expect(queryByTestId("channels")).not.toBeNull();
    expect(onCinder).toHaveBeenCalledTimes(1);
    act(() => {
      window.dispatchEvent(new CustomEvent("loriax:toggle-chat-panel"));
    });
    expect(queryByTestId("channels")).toBeNull();
    expect(onCinder).toHaveBeenCalledTimes(1);
    window.removeEventListener(CLOSE_CINDER_PANEL_EVENT, onCinder);
  });

  it("ne demande rien au montage quand il était déjà ouvert", () => {
    localStorage.setItem("chat-panel-open", "true");
    const onCinder = vi.fn();
    window.addEventListener(CLOSE_CINDER_PANEL_EVENT, onCinder);
    render(<ChatPanel />);
    expect(onCinder).not.toHaveBeenCalled();
    window.removeEventListener(CLOSE_CINDER_PANEL_EVENT, onCinder);
  });
});
