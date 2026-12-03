import { getSystemPrompt, interpolatePrompt } from "@/lib/ai/prompt-resolver";
import { withChatGuardrails } from "@/lib/ai/chat-guardrails";
import type { ChatActionsSettings } from "@/lib/ai/chat-actions-settings";
import { getHooks } from "@/lib/modules/hooks";

export interface CinderPromptInput {
  ragBlock: string;
  pageContext: string;
  hasTools: boolean;
  actions: ChatActionsSettings;
  /** Langue de l'interface (code court), repli quand celle de la question est ambiguë. */
  locale?: string;
}

/**
 * Prompt système de Cinder : prompt `chat` (builtin ou surchargé en base),
 * garde-fous non surchargeables, puis consignes d'aide issues des hooks
 * (l'édition communautaire reste muette sur le signalement).
 */
export async function buildCinderSystemPrompt(
  input: CinderPromptInput,
): Promise<{ system: string; versionId?: string }> {
  const { prompt, versionId } = await getSystemPrompt("chat");
  const base = withChatGuardrails(
    interpolatePrompt(prompt, {
      contexte_rag: input.ragBlock,
      contexte_additionnel: input.pageContext,
    }),
    { hasTools: input.hasTools, actions: input.actions },
  );
  const help = getHooks().help;
  const fallback = input.locale ? `dans la langue de l'interface (${input.locale})` : "en français";
  const languageRule = `LANGUE :
- Réponds dans la langue du dernier message de l'utilisateur, quelle que soit la langue de ces consignes, de la documentation ou de l'interface.
- Si cette langue est ambiguë (message très court, mélange de langues), réponds ${fallback}.
- Garde les noms de menus et d'écrans tels qu'ils figurent dans la documentation.
`;
  const helpRules = `AIDE PRODUIT :
- Si l'information n'existe pas dans la documentation, dis-le et invite l'utilisateur à reformuler sa question${help.unansweredHint()}.${help.systemPromptAddendum()}`;
  return { system: `${base}\n\n${languageRule}\n${helpRules}`, versionId };
}
