/**
 * Rejeu d'historique et plafond de classification (V14.2.3, R6).
 *
 * Une réponse de l'assistant peut citer ce que le RAG ou les outils sur les
 * bases lui ont fourni, jusqu'au plafond du fournisseur qui l'a produite. Elle
 * porte donc une marque d'origine (nature du fournisseur) à l'enregistrement.
 * Au rejeu vers un fournisseur cloud, toute réponse produite par un fournisseur
 * local, ou sans marque (antérieure à cette règle), est remplacée par un
 * marqueur neutre : son contenu n'est jamais renvoyé. Module pur.
 */
import type { UIMessage } from "ai";
import type { ProviderLocality } from "@/lib/ai/classification-policy";

type Part = UIMessage["parts"][number];

export const ORIGIN_PART_TYPE = "data-origin";

export const WITHHELD_REPLY_TEXT =
  "[réponse précédente non rejouée : produite par un fournisseur local ou d'origine inconnue, son contenu peut dépasser le niveau accepté par le fournisseur actuel]";

export function originPart(locality: ProviderLocality): Part {
  return { type: ORIGIN_PART_TYPE, data: { locality } } as unknown as Part;
}

function originOf(m: UIMessage): ProviderLocality | null {
  for (const p of m.parts ?? []) {
    if (p.type !== ORIGIN_PART_TYPE) continue;
    const v = (p as unknown as { data?: { locality?: unknown } }).data?.locality;
    if (v === "local" || v === "cloud") return v;
  }
  return null;
}

/** Messages à rejouer vers un fournisseur de cette nature. Local : tout est rejoué. */
export function guardHistoryForLocality(messages: UIMessage[], locality: ProviderLocality): UIMessage[] {
  if (locality === "local") return messages;
  return messages.map((m) => {
    if (m.role !== "assistant") return m;
    if (originOf(m) === "cloud") return m;
    return { ...m, parts: [{ type: "text", text: WITHHELD_REPLY_TEXT } as Part] };
  });
}
