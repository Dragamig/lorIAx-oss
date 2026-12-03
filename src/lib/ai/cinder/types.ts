import type { UIMessage } from "ai";

export type CinderBody =
  | { mode: "stateless"; messages: UIMessage[]; context: string }
  | { mode: "history"; conversationId: string | null; text: string; context: string };
