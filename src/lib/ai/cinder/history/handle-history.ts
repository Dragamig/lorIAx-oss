import "server-only";
import { randomUUID } from "node:crypto";
import type { UIMessage } from "ai";
import { logger } from "@/lib/logger";
import {
  appendMessage,
  createConversationWithMessage,
  getOwnConversation,
  linkProposalsToMessage,
  loadMessages,
} from "./store";
import { fitHistoryToBudget } from "./context-window";
import { deriveTitle } from "./title";
import { extractProposalIds, toStoredAssistant, wellFormed } from "./persist";
import { guardHistoryForLocality, originPart } from "./locality-guard";
import type { ProviderLocality } from "@/lib/ai/classification-policy";

type Scope = { orgId: string; userId: string };

export type PreparedHistory = {
  conversationId: string;
  isNew: boolean;
  userMessage: UIMessage;
  /** Messages reduits envoyes au modele (historique charge en base + nouveau message). */
  modelInput: UIMessage[];
};

/** Resolution de la conversation et fenetre de contexte. `null` : conversation introuvable (404 muet). */
export async function prepareHistory(
  scope: Scope,
  body: { conversationId: string | null; text: string },
  /** Nature du fournisseur qui recevra l'historique (V14.2.3, R6). */
  locality: ProviderLocality,
): Promise<PreparedHistory | null> {
  const userMessage: UIMessage = {
    id: randomUUID(),
    role: "user",
    parts: [{ type: "text", text: wellFormed(body.text) }],
  };
  let history: UIMessage[] = [];
  let conversationId: string;
  const isNew = body.conversationId === null;
  if (body.conversationId) {
    const own = await getOwnConversation({ id: body.conversationId, ...scope });
    if (!own) return null;
    conversationId = own.id;
    history = await loadMessages({ conversationId, ...scope });
  } else {
    conversationId = randomUUID();
  }
  const { kept } = fitHistoryToBudget([...guardHistoryForLocality(history, locality), userMessage]);
  return { conversationId, isNew, userMessage, modelInput: kept };
}

/** Ecrit le message utilisateur avant le flux. Leve en cas d'echec (500 generique cote moteur). */
export async function writeUserMessage(scope: Scope, p: PreparedHistory): Promise<boolean> {
  if (p.isNew) {
    const text = (p.userMessage.parts[0] as { text: string }).text;
    await createConversationWithMessage({
      id: p.conversationId,
      ...scope,
      title: deriveTitle(text),
      message: { id: p.userMessage.id, parts: p.userMessage.parts },
    });
    return true;
  }
  return appendMessage({
    conversationId: p.conversationId,
    ...scope,
    id: p.userMessage.id,
    role: "user",
    parts: p.userMessage.parts,
    status: "complete",
  });
}

type Outcome = Parameters<typeof toStoredAssistant>[0]["outcome"];

/** Enregistre la reponse de l'assistant. Ne leve jamais, ne journalise aucun contenu. */
export async function persistAssistantReply(args: {
  scope: Scope;
  conversationId: string;
  responseMessage: UIMessage;
  outcome: Outcome;
  providerFailed: boolean;
  /** Nature du fournisseur qui a produit la réponse : marque d'origine pour le rejeu. */
  locality: ProviderLocality;
}): Promise<void> {
  try {
    // Les identifiants de proposition sont lus sur les parties d'origine, avant troncature.
    const proposalIds = extractProposalIds(args.responseMessage?.parts ?? []);
    // AI SDK 6.0.320 : l'annulation du corps de réponse appelle onFinish avec "unknown" (pas "aborted").
    const outcome: Outcome = args.outcome.status === "unknown" ? { status: "aborted" } : args.outcome;
    const stored = toStoredAssistant({ responseMessage: args.responseMessage, outcome });
    const status = args.providerFailed ? "error" : stored.status;
    if (stored.parts.length === 0 && status === "complete") return;
    const messageId = randomUUID();
    const written = await appendMessage({
      conversationId: args.conversationId,
      ...args.scope,
      id: messageId,
      role: "assistant",
      parts: [...stored.parts, originPart(args.locality)],
      status,
    });
    if (!written) return;
    await linkProposalsToMessage({
      ...args.scope,
      conversationId: args.conversationId,
      messageId,
      proposalIds,
    });
  } catch (e) {
    const code = (e as { code?: unknown })?.code;
    logger.error({ code: typeof code === "string" ? code : "unknown" }, "[Cinder] history write failed");
  }
}
