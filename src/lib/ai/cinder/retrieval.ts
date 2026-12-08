import { ilike, or, and, inArray, notInArray, sql, asc } from "drizzle-orm";
import { db } from "@/lib/db";
import { documents } from "@/lib/db/schema";
import { escapeLike } from "@/lib/databases/like-escape";
import { searchSemantic, isEmbeddingConfiguredAsync } from "@/lib/ai/embeddings";
import { rerankCandidates, fetchLimitForRerank } from "@/lib/ai/rerank";
import { classificationsAbove, isClassificationAllowed, type ProviderLocality } from "@/lib/ai/classification-policy";
import { sanitizeRagContent } from "@/lib/ai/sanitize-content";
import { isKbEmbeddingConfigured, searchKb } from "@/lib/kb/kb";
import { evaluateDocGate, type DocGateSignal } from "./doc-gate";
import { buildMediaChatContext } from "@/lib/media/ai/content-search";
import { isModuleActive } from "@/lib/modules/enablement";
import type { SessionUser } from "@/types";

import logger from "@/lib/logger";
/**
 * RAG documents : recherche sémantique si disponible, sinon repli ILIKE reclassé.
 * Aucun espace accessible ou requête trop courte : aucun contexte (fail-closed).
 */
export async function buildDocumentContext(input: {
  query: string;
  user: SessionUser;
  orgId: string | null;
  spaceIds: string[];
  admin: boolean;
  /** Nature du fournisseur de chat RÉELLEMENT appelé (V14.2.3). */
  locality: ProviderLocality;
}): Promise<string> {
  const { query: lastMessage, user, orgId, spaceIds, admin, locality } = input;
  let contextDocs = "";
  // V14.2.3 : les fragments dépassant le plafond du fournisseur de chat sont
  // retirés (pour tous, admins compris) sans refuser le chat.

  if (lastMessage.length > 3 && spaceIds.length > 0) {
    if (await isEmbeddingConfiguredAsync()) {
      try {
        // Recherche sémantique scopée sur les espaces accessibles.
        const semanticResults = await searchSemantic(lastMessage, 5, {
          spaceIds,
          viewerId: user.id,
          isGlobalAdmin: admin,
          organizationId: orgId,
        });

        if (semanticResults.length > 0) {
          // Retirer les documents « secret » (non-admins) et ceux au-dessus du
          // plafond du fournisseur.
          let allowed = semanticResults;
          {
            const docIds = [
              ...new Set(semanticResults.map((r) => r.documentId)),
            ];
            const docs = await db
              .select({
                id: documents.id,
                classification: documents.classification,
              })
              .from(documents)
              .where(inArray(documents.id, docIds));
            const blocked = new Set(
              docs
                .filter(
                  (d) =>
                    (!admin && d.classification === "secret") ||
                    !isClassificationAllowed(d.classification, locality)
                )
                .map((d) => d.id)
            );
            allowed = semanticResults.filter((r) => !blocked.has(r.documentId));
          }

          if (allowed.length > 0) {
            contextDocs = allowed
              .map((r) => sanitizeRagContent(r.chunkText))
              .join("\n\n---\n\n");
          }
        }
      } catch {
        // Fallback vers ILIKE
      }
    }

    // Fallback ILIKE si pas de résultats sémantiques
    if (!contextDocs) {
      const pattern = `%${escapeLike(lastMessage.slice(0, 100))}%`;

      // SEC-01 : filtrage par espace (org courante) + classification
      const conditions = [
        or(
          ilike(documents.title, pattern),
          ilike(documents.contentText, pattern)
        ),
        inArray(documents.spaceId, spaceIds),
      ];

      const excluded: string[] = [
        ...(admin ? [] : ["secret"]),
        ...classificationsAbove(locality),
      ];
      if (excluded.length > 0) {
        conditions.push(
          notInArray(
            documents.classification,
            [...new Set(excluded)] as ("secret" | "confidential")[]
          )
        );
      }

      // Troncature côté SQL : seuls les 1500 premiers caractères servent
      // (reclassement puis extrait de contexte), inutile de rapatrier le
      // texte entier de chaque document candidat.
      const relevantDocs = await db
        .select({
          title: documents.title,
          classification: documents.classification,
          contentText: sql<string>`substring(${documents.contentText}, 1, 1500)`,
        })
        .from(documents)
        .where(and(...conditions))
        // Ordre stable : sans ORDER BY, l'ensemble des candidats soumis au
        // reclassement pourrait varier d'un appel à l'autre pour une même
        // recherche, et avec lui le résultat final et la clé de cache du
        // reclassement (cf. le même correctif dans searchKbFallback).
        .orderBy(asc(documents.id))
        .limit(fetchLimitForRerank(5));

      // Le repli ILIKE ne classe rien par pertinence : reclassement avant usage.
      const reclasses = await rerankCandidates(lastMessage, relevantDocs, {
        getText: (doc) => `${doc.title}\n\n${(doc.contentText || "").slice(0, 1500)}`,
        getClassification: (doc) => doc.classification,
        topN: 5,
        surface: "chat",
        userId: user.id,
        organizationId: orgId,
      });

      if (reclasses.length > 0) {
        contextDocs = reclasses
          .map(
            (d) =>
              `## ${sanitizeRagContent(d.title)}\n${sanitizeRagContent(
                (d.contentText || "").slice(0, 500)
              )}`
          )
          .join("\n\n---\n\n");
      }
    }
  }

  return contextDocs;
}

/**
 * Médias de la médiathèque : identité de la session et organisation de la requête
 * fermées ici (jamais fournies par le modèle), seulement si le module est actif.
 */
export async function buildMediaContext(input: {
  query: string;
  user: SessionUser;
  orgId: string | null;
  locality: ProviderLocality;
}): Promise<string> {
  const { query, user, orgId, locality } = input;
  if (query.length <= 3 || !orgId) return "";
  try {
    if (await isModuleActive("library", orgId)) {
      return await buildMediaChatContext(user, orgId, query, locality);
    }
  } catch (err) {
    logger.error({ err }, "[Cinder] media context error:");
  }
  return "";
}

export interface ProductDocsResult {
  text: string;
  confident: boolean;
  bestScore: number | null;
  /** "lexical" = repli ILIKE (pas d'embeddings) : le garde-fou documentaire est inactif. */
  mode: "vector" | "lexical";
  /** Signal ayant fondé le verdict (null si aucun hit ou erreur). */
  signal: DocGateSignal | null;
  /** Meilleur score du reranker parmi les hits (null si reranker éteint). */
  bestRerankScore: number | null;
  /** Outils tiers cités par la question mais absents de la documentation. */
  missingTools: string[];
}

const NO_PRODUCT_DOCS: ProductDocsResult = {
  text: "",
  confident: false,
  bestScore: null,
  mode: "vector",
  signal: null,
  bestRerankScore: null,
  missingTools: [],
};

/**
 * Documentation produit (KB d'aide, commune à l'instance), extraits assainis.
 * Le verdict `evaluateDocGate` (reranker, écart cosinus ou lexical, et outil
 * tiers nommé) décide des hits injectés ; `confident` indique qu'au moins un
 * hit pertinent fonde la réponse.
 */
export async function buildProductDocs(
  query: string,
  userId: string,
  limit = 3,
): Promise<ProductDocsResult> {
  if (query.length <= 3) return NO_PRODUCT_DOCS;
  try {
    const mode = (await isKbEmbeddingConfigured()) ? "vector" : "lexical";
    const hits = await searchKb(query, limit, userId);
    const verdict = evaluateDocGate(query, hits);
    return {
      text: verdict.relevant.map((h) => sanitizeRagContent(h.chunkText)).join("\n\n---\n\n"),
      confident: verdict.confident,
      bestScore: hits.length > 0 ? Math.max(...hits.map((h) => h.score)) : null,
      mode,
      signal: verdict.signal,
      bestRerankScore: verdict.bestRerankScore,
      missingTools: verdict.missingTools,
    };
  } catch (err) {
    logger.error({ err }, "[Cinder] searchKb error:");
    return NO_PRODUCT_DOCS;
  }
}
