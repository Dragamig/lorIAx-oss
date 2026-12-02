/**
 * Balises de délimitation employées par les prompts du produit (blocs RAG de
 * `cinder/engine.ts`, médias de `media/ai/content-search.ts`, consignes de
 * `chat-guardrails.ts`). Un contenu de document ne doit ni les ouvrir ni les
 * fermer : toute nouvelle balise de gabarit s'ajoute ici.
 */
export const PROMPT_DELIMITER_TAGS = ["context", "product_docs", "media_context", "media"] as const;

// Caractères invisibles qui scindent un nom de balise (hors ZWJ/ZWNJ, utiles aux émojis et à certaines écritures).
const INVISIBLE = /[\u00AD\u200B\u200E\u200F\u2060\uFEFF]/g;
const GAP = "[\\s\\u00AD\\u200B-\\u200F\\u2060\\uFEFF]*";
const DELIMITER_OPEN = new RegExp(
  `(?:<|&lt;|&#0*60;|&#x0*3c;)(?=${GAP}\\/?${GAP}(?:${PROMPT_DELIMITER_TAGS.join("|")})(?![a-z0-9_]))`,
  "gi",
);

/**
 * Neutralise les marqueurs de contrôle dans le contenu RAG
 * pour empêcher les injections de prompt via des documents craftés.
 */
export function sanitizeRagContent(text: string, maxLength = 2000): string {
  return text
    .replace(INVISIBLE, "")
    .replace(/\b(system|user|assistant|human)\s*:/gi, (match) =>
      match.replace(/:/g, "：")
    )
    // Balises de délimitation du prompt : le `<` (ou son entité) est remplacé par un
    // chevron pleine chasse, un document ne peut ni fermer ni ouvrir un bloc.
    .replace(DELIMITER_OPEN, "＜")
    .replace(/<\/?(?:system|instruction|prompt|role|tool|function)[^>]*>/gi, "")
    .replace(/```(?:system|instruction|prompt)/gi, "```text")
    .slice(0, maxLength);
}
