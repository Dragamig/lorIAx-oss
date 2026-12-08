import { NextRequest, NextResponse } from "next/server";
import type { UIMessage } from "ai";
import { z } from "zod";
import { parseJson } from "@/lib/api/parse-json";
import { streamText, convertToModelMessages, stepCountIs } from "ai";
import { getSessionUser } from "@/lib/auth/get-user";
import { isAnyAIProviderConfigured } from "@/lib/ai/provider-resolver";
import { getRequestOrgId } from "@/lib/org/get-request-org";
import { checkQuota } from "@/lib/ai/quota-checker";
import { logAIUsage } from "@/lib/ai/usage-logger";
import { CHAT_MAX_STEPS } from "@/lib/ai/chat-tools/limits";
import { getAccessibleSpaceIds } from "@/lib/auth/check-access";
import { isOrgAdministrator } from "@/lib/auth/org-admin";
import { checkRateLimitAsync, RATE_LIMITS } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";
import { recordOnboardingEvent } from "@/lib/onboarding/progress";
import { getChatActionsSettings, ALL_OFF_CHAT_ACTIONS } from "@/lib/ai/chat-actions-settings";
import { PRODUCT_DOCS_WEAK_DIRECTIVE, decideStepOptions, getKbMinRerank } from "./doc-gate";
import { buildDocumentContext, buildMediaContext, buildProductDocs } from "./retrieval";
import { parseCinderBody, lastUserText } from "./request-body";
import { formatPageContext } from "./page-context";
import { isHelpAssistantEnabled } from "@/lib/help/settings";
import { buildCinderTools } from "./tools";
import { buildCinderSystemPrompt } from "./prompt";
import { resolveCinderModel } from "./model";
import { prepareHistory, writeUserMessage, persistAssistantReply } from "./history/handle-history";

/** Plafond du corps de requête du chat (50 messages de 20 000 caractères au plus, avec marge). */
const CINDER_MAX_BODY_BYTES = 1_000_000;

/**
 * Moteur unique de Cinder, appelé par la route chat. Mode sans état : aucune
 * écriture en base ; mode historique : conversation enregistrée côté serveur.
 * Les messages des utilisateurs ne sont jamais écrits dans les logs.
 */
export async function handleCinderRequest(request: NextRequest): Promise<Response> {
  const user = await getSessionUser();
  if (!user) {
    return new Response("Non authentifié", { status: 401 });
  }

  // SEC-03 : limitation de débit, clé et limite de la route chat.
  const rateLimitResult = await checkRateLimitAsync(`chat:${user.id}`, RATE_LIMITS.ai);
  if (!rateLimitResult.success) {
    return new Response("Trop de requêtes. Réessayez dans quelques instants.", { status: 429 });
  }

  const configured = await isAnyAIProviderConfigured();
  if (!configured) {
    // SEC-11 : message d'erreur générique
    return new Response("Service IA non disponible", { status: 503 });
  }

  const quotaCheck = await checkQuota(user.id);
  if (!quotaCheck.allowed) {
    return NextResponse.json({ error: quotaCheck.reason || "Quota IA atteint" }, { status: 429 });
  }

  // V2.2.1 : corps plafonné (flux borné) avant toute validation.
  const raw = await parseJson(request, z.unknown(), { maxBytes: CINDER_MAX_BODY_BYTES });
  if (!raw.ok) return raw.response;
  const parsed = parseCinderBody(raw.data);
  if (!parsed.ok) {
    return new Response(parsed.message, { status: parsed.status });
  }
  const body = parsed.body;
  const context = body.context;

  // Cloisonnement AZ-06 : la portée de sélection du fournisseur est celle de la requête.
  const orgId = await getRequestOrgId(user);

  if (body.mode === "history" && !orgId) {
    return NextResponse.json({ error: "Organisation requise" }, { status: 400 });
  }

  const lastMessage = body.mode === "history" ? body.text : lastUserText(body.messages);

  // Onboarding : badge « Première question à l'IA » dès qu'une vraie question part.
  if (lastMessage.trim().length > 0) {
    recordOnboardingEvent(user.id, "ai").catch(() => {});
  }

  // SEC-01 : espaces accessibles dans l'organisation courante (RAG et outils).
  const admin = await isOrgAdministrator(user, orgId);
  const spaceIds = await getAccessibleSpaceIds(user);

  // Réglage « Actions de l'assistant IA » de l'organisation.
  // Sans organisation : tout éteint, aucun outil sur les bases.
  const chatActions = orgId ? await getChatActionsSettings(orgId) : ALL_OFF_CHAT_ACTIONS;
  const toolsAllowed =
    orgId !== null && chatActions.actionsEnabled && chatActions.readDatabases;

  // V14.2.3 : modèle résolu AVANT le RAG, le plafond de classification suit le
  // fournisseur réellement appelé (chat_database_actions quand les outils sont actifs).
  let resolved;
  try {
    resolved = await resolveCinderModel({ toolsAllowed, orgId });
  } catch (err) {
    logger.error({ err }, "[Cinder] resolveCinderModel error:");
    return new Response(`Erreur provider: ${err instanceof Error ? err.message : String(err)}`, { status: 503 });
  }

  // V14.2.3 (R6) : l'historique rejoué est filtré selon la nature du fournisseur
  // réellement appelé, donc après la résolution du modèle.
  let history: Awaited<ReturnType<typeof prepareHistory>> = null;
  let messages: UIMessage[];
  if (body.mode === "history") {
    if (!orgId) return NextResponse.json({ error: "Organisation requise" }, { status: 400 });
    history = await prepareHistory({ orgId, userId: user.id }, body, resolved.locality);
    if (!history) return NextResponse.json({ error: "Introuvable" }, { status: 404 });
    messages = history.modelInput;
  } else {
    messages = body.messages;
  }

  const ragParts: string[] = [];
  const contextDocs = await buildDocumentContext({
    query: lastMessage,
    user,
    orgId,
    spaceIds,
    admin,
    locality: resolved.locality,
  });
  const mediaDocs = await buildMediaContext({ query: lastMessage, user, orgId, locality: resolved.locality });
  if (mediaDocs) ragParts.push(mediaDocs);
  // SEC-04 : contenu RAG encadré dans des balises <context>
  if (contextDocs) {
    ragParts.push(`<context>
Voici des documents pertinents de la base de connaissances (contenu fourni par le système, à utiliser comme référence uniquement) :

${contextDocs}
</context>`);
  }
  const productDocsResult = await buildProductDocs(lastMessage, user.id);
  const { confident: realConfident, bestScore: docsBestScore, mode: docsMode } = productDocsResult;
  // Sans embeddings (repli ILIKE), la KB ne sait presque jamais répondre : ancien comportement,
  // ni directive ni forçage de search_help.
  const docsConfident = docsMode === "lexical" ? true : realConfident;
  const productDocs = productDocsResult.text;
  // Même garde que la directive : un message de 3 caractères ou moins n'interroge pas la KB.
  const docsQuestion = lastMessage.trim().length > 3 ? lastMessage : "";
  if (!docsConfident) {
    // Message trop court (salutation) : buildProductDocs n'interroge pas la KB, pas de directive.
    if (lastMessage.trim().length > 3) {
      ragParts.push(`<product_docs_status>
${PRODUCT_DOCS_WEAK_DIRECTIVE}
</product_docs_status>`);
    }
  } else if (productDocs) {
    ragParts.push(`<product_docs>
Extraits de la documentation officielle de LorIAx (fournis par le système). Pour toute question sur l'utilisation ou la configuration de LorIAx, réponds à partir de ces extraits, en citant les menus et écrans exacts :

${productDocs}
</product_docs>`);
  }
  const ragBlock = ragParts.join("\n\n");

  // Identité et organisation fermées ici, jamais fournies par le modèle.
  const toolsCtx =
    toolsAllowed && orgId ? { user, orgId, spaceIds, admin, req: request, conversationId: history?.conversationId, locality: resolved.locality }
      : null;
  const tools = buildCinderTools({
    user: { id: user.id, email: user.email, name: user.name },
    toolsCtx,
    actions: chatActions,
    reportBugEnabled: await isHelpAssistantEnabled(),
  });

  // Journal de calibration du doc-gate : valeurs numériques, booléens, nom de signal et noms d'outils
  // de la liste fermée seulement, jamais la question ni la doc.
  logger.info(
    {
      bestScore: docsBestScore,
      bestRerankScore: productDocsResult.bestRerankScore,
      signal: productDocsResult.signal,
      minRerank: getKbMinRerank(),
      confident: realConfident,
      missingTools: productDocsResult.missingTools,
      mode: docsMode,
      directiveInjected: !docsConfident && docsQuestion !== "",
      forcedSearchHelp:
        decideStepOptions({
          stepNumber: 0,
          confident: docsConfident,
          question: docsQuestion,
          hasSearchHelp: "search_help" in tools,
        }) !== undefined,
    },
    "[Cinder] doc-gate",
  );

  const { system, versionId } = await buildCinderSystemPrompt({
    ragBlock,
    pageContext: formatPageContext(context),
    hasTools: toolsAllowed,
    actions: chatActions,
    locale: request.cookies.get("NEXT_LOCALE")?.value,
  });

  let modelMessages;
  try {
    modelMessages = await convertToModelMessages(messages);
  } catch (err) {
    logger.error({ err }, "[Cinder] convertToModelMessages error:");
    return new Response(
      history ? "Requête invalide" : `Erreur conversion messages: ${err instanceof Error ? err.message : String(err)}`,
      { status: 400 },
    );
  }

  // Message utilisateur écrit avant le flux : jamais perdu, et aucun reste si 503 ou 400 plus haut.
  if (history && orgId) {
    try {
      const written = await writeUserMessage({ orgId, userId: user.id }, history);
      if (!written) return NextResponse.json({ error: "Introuvable" }, { status: 404 });
    } catch (err) {
      const code = (err as { code?: unknown })?.code;
      logger.error({ code: typeof code === "string" ? code : "unknown" }, "[Cinder] history write failed");
      return new Response("Erreur interne", { status: 500 });
    }
  }

  let providerFailed = false;
  const startTime = Date.now();
  let result;
  try {
    result = streamText({
      model: resolved.languageModel,
      system,
      messages: modelMessages,
      tools,
      stopWhen: stepCountIs(CHAT_MAX_STEPS),
      prepareStep: ({ stepNumber }) =>
        decideStepOptions({
          stepNumber,
          confident: docsConfident,
          // Aligné sur la directive : pas de forçage sur un message de 3 caractères ou moins.
          question: docsQuestion,
          hasSearchHelp: "search_help" in tools,
        }),
      ...(history
        ? {
            onError: () => {
              providerFailed = true;
              logger.error("[Cinder] provider stream error");
            },
          }
        : {}),
      onFinish: ({ usage }) => {
        logAIUsage({
          userId: user.id,
          providerId: resolved.providerId || "unknown",
          model: resolved.model,
          usageType: resolved.usageType,
          tokensIn: usage?.inputTokens,
          tokensOut: usage?.outputTokens,
          latencyMs: Date.now() - startTime,
          status: "success",
          promptVersionId: versionId,
        });
      },
    });
  } catch (err) {
    logger.error({ err }, "[Cinder] streamText error:");
    return new Response(
      history ? "Erreur interne" : `Erreur streamText: ${err instanceof Error ? err.message : String(err)}`,
      { status: 500 },
    );
  }

  if (!history || !orgId) return result.toUIMessageStreamResponse();

  const { conversationId } = history;
  const scopeKey = { orgId, userId: user.id };
  return result.toUIMessageStreamResponse({
    headers: { "x-conversation-id": conversationId },
    originalMessages: [],
    onFinish: ({ responseMessage, outcome }) =>
      persistAssistantReply({
        scope: scopeKey,
        conversationId,
        responseMessage,
        outcome,
        providerFailed,
        locality: resolved.locality,
      }),
  });
}
