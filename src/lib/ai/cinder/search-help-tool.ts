import { tool } from "ai";
import { z } from "zod";
import { searchKb } from "@/lib/kb/kb";
import { sanitizeRagContent } from "@/lib/ai/sanitize-content";
import { evaluateDocGate } from "./doc-gate";

import logger from "@/lib/logger";
const SEARCH_HELP_LIMIT = 5;

const NO_RELEVANT_DOCS_NOTE =
  "Aucune documentation pertinente sur ce sujet. Réponds en une ligne que ce n'est pas documenté.";

/**
 * Outil de recherche dans la documentation produit. L'identité de l'utilisateur
 * est fermée par closure : le modèle ne la fournit jamais.
 */
export function createSearchHelpTool(userId: string) {
  return tool({
    description:
      "Recherche dans la documentation officielle de LorIAx (menus, écrans, réglages, fonctionnement). À utiliser pour toute question sur l'utilisation ou la configuration de LorIAx.",
    inputSchema: z.object({ query: z.string().min(3).max(300) }),
    execute: async ({ query }) => {
      try {
        const hits = await searchKb(query, SEARCH_HELP_LIMIT, userId);
        // La question évaluée est la reformulation du modèle (`query`).
        const relevant = evaluateDocGate(query, hits).relevant.slice(0, SEARCH_HELP_LIMIT);
        if (relevant.length === 0) {
          return { results: [], note: NO_RELEVANT_DOCS_NOTE };
        }
        return {
          results: relevant.map((h) => ({
            title: h.title,
            source: h.source,
            text: sanitizeRagContent(h.chunkText),
          })),
        };
      } catch (err) {
        logger.error({ err }, "[Cinder] search_help error:");
        return { results: [], error: "Recherche indisponible" };
      }
    },
  });
}
