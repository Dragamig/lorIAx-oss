import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { aiProviders } from "@/lib/db/schema";
import { secretContext } from "@/lib/crypto-format";
import { eq } from "drizzle-orm";
import { decrypt } from "@/lib/crypto";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { streamText } from "ai";
import { logAIUsage } from "@/lib/ai/usage-logger";
import { getSessionUser } from "@/lib/auth/get-user";
import { hasGlobalRole } from "@/lib/auth/rbac";
import { resolveProviderScope } from "../providers/scope";
import { parseJson } from "@/lib/api/parse-json";
import { z } from "zod";

const playgroundSchema = z
  .object({
    providerId: z.string().uuid(),
    model: z.string().min(1).max(255),
    systemPrompt: z.string().max(100_000).nullish(),
    userPrompt: z.string().min(1).max(100_000),
    temperature: z.number().min(0).max(2).optional(),
    maxTokens: z.number().int().min(1).max(200_000).optional(),
    topP: z.number().min(0).max(1).optional(),
  })
  .strict();

/**
 * Bac à sable d'inférence (audit AZ-06, lot 6).
 *
 * La route chargeait le fournisseur par identifiant nu, déchiffrait sa clé
 * d'API et exécutait l'inférence : l'administrateur de l'organisation A
 * consommait donc la clé de l'organisation B, facturée à B, en devinant ou en
 * relevant un identifiant. C'est exactement le trou que le module de portée
 * referme sur les quatre verbes de `/api/admin/ai/providers` ; il est appliqué
 * ici, en lecture (`write: false`), comme sur la détection de modèles d'un
 * fournisseur enregistré : un fournisseur de portée instance reste utilisable
 * par un admin d'organisation, c'est la configuration partagée qui sert déjà à
 * toute l'inférence de l'instance, alors qu'un fournisseur d'un AUTRE tenant
 * rend un 404 muet, avant tout déchiffrement.
 */
export async function POST(request: NextRequest) {
  const user = await getSessionUser();
  if (!user || !hasGlobalRole(user.globalRole, "admin")) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 403 });
  }

  const parsed = await parseJson(request, playgroundSchema);
  if (!parsed.ok) return parsed.response;
  const {
    providerId,
    model,
    systemPrompt,
    userPrompt,
    temperature = 0.7,
    maxTokens = 2048,
    topP = 1,
  } = parsed.data;

  if (!providerId || !model || !userPrompt) {
    return NextResponse.json(
      { error: "providerId, model et userPrompt sont requis" },
      { status: 400 }
    );
  }

  // Confrontation de portée AVANT tout chargement complet : la suite déchiffre
  // une clé d'API et la dépense.
  const scope = await resolveProviderScope(user, providerId, false);
  if (!scope.ok) return scope.response;

  // Load provider
  const [provider] = await db
    .select()
    .from(aiProviders)
    .where(eq(aiProviders.id, providerId))
    .limit(1);

  if (!provider) {
    return NextResponse.json(
      { error: "Fournisseur introuvable" },
      { status: 404 }
    );
  }

  // Decrypt API key if present
  let apiKey: string | undefined;
  if (provider.apiKeyEnc) {
    try {
      apiKey = decrypt(provider.apiKeyEnc, secretContext("ai_providers", "api_key_enc", provider.id));
    } catch {
      return NextResponse.json(
        { error: "Impossible de déchiffrer la clé API du fournisseur" },
        { status: 500 }
      );
    }
  }

  // Create provider instance based on connectorType
  let aiProvider;
  if (provider.connectorType === "anthropic") {
    aiProvider = createAnthropic({ apiKey });
  } else {
    // openai_compatible — covers OpenAI, Ollama, etc.
    aiProvider = createOpenAI({
      apiKey: apiKey || "ollama",
      baseURL: provider.apiBaseUrl || undefined,
    });
  }

  const startTime = Date.now();

  const result = streamText({
    model: aiProvider.languageModel(model),
    system: systemPrompt || undefined,
    prompt: userPrompt,
    temperature,
    maxOutputTokens: maxTokens,
    topP,
    onFinish: ({ usage, text }) => {
      const latencyMs = Date.now() - startTime;
      const pricing = provider.pricing as Record<string, number> | null;
      let costEstimate: number | undefined;

      if (pricing && usage) {
        const inputCost =
          (usage.inputTokens || 0) * (pricing.inputPerMillion || 0) / 1_000_000;
        const outputCost =
          (usage.outputTokens || 0) * (pricing.outputPerMillion || 0) / 1_000_000;
        costEstimate = inputCost + outputCost;
      }

      logAIUsage({
        userId: user.id,
        providerId: provider.id,
        model,
        usageType: "playground",
        tokensIn: usage?.inputTokens,
        tokensOut: usage?.outputTokens,
        latencyMs,
        status: "success",
        costEstimate,
        requestBody: JSON.stringify({
          systemPrompt: systemPrompt?.slice(0, 200),
          userPrompt: userPrompt.slice(0, 200),
        }),
        responseBody: text?.slice(0, 500),
      });
    },
  });

  return result.toTextStreamResponse();
}
