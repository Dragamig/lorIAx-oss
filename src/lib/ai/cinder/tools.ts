import type { Tool } from "ai";
import { createChatTools } from "@/lib/ai/chat-tools";
import type { ChatToolContext } from "@/lib/ai/chat-tools/context";
import type { ChatActionsSettings } from "@/lib/ai/chat-actions-settings-shared";
import { getHooks, type HelpUser } from "@/lib/modules/hooks";
import { createSearchHelpTool } from "./search-help-tool";

type Input = {
  user: HelpUser;
  /** Non null only when database tools are allowed (decided by the engine). */
  toolsCtx: ChatToolContext | null;
  actions: ChatActionsSettings;
  /** Faux : `report_bug` (outil de l'édition commerciale) n'est pas offert. */
  reportBugEnabled: boolean;
};

/**
 * Assembles Cinder's tools. Precedence: core tools override hook tools.
 * Hook tool names come from the hook, never hard-coded here.
 */
export function buildCinderTools({ user, toolsCtx, actions, reportBugEnabled }: Input): Record<string, Tool> {
  const allHookTools = getHooks().help.tools({ id: user.id, email: user.email, name: user.name });
  const hookTools = Object.fromEntries(
    Object.entries(allHookTools).filter(([name]) => reportBugEnabled || name !== "report_bug"),
  );
  const dbTools = toolsCtx ? createChatTools(toolsCtx, actions) : {};
  return {
    ...hookTools,
    ...(dbTools as Record<string, Tool>),
    search_help: createSearchHelpTool(user.id),
  };
}
