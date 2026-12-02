/**
 * Politique de classification des contenus envoyés à l'IA (ASVS V14.2.3).
 *
 * Un fournisseur est « local » (le contenu ne quitte pas le réseau de
 * l'instance) ou « cloud » (tiers). Chaque nature a un plafond de
 * classification accepté : au-delà, le contenu n'est ni résumé, ni injecté
 * dans le chat, ni indexé. Fonctions pures, partagées par le résumé, le RAG
 * du chat et l'indexation vectorielle.
 */
import type { ClassificationLevel } from "@/lib/auth/classification";

export type ProviderLocality = "local" | "cloud";

const ORDER: ClassificationLevel[] = ["public", "internal", "confidential", "secret"];

const CEILING: Record<ProviderLocality, ClassificationLevel> = {
  cloud: "internal",
  local: "secret",
};

export const CLASSIFICATION_REFUSAL_MESSAGE =
  "Ce document est classifié au-dessus du niveau accepté par le fournisseur IA configuré (hébergé hors de l'instance). Utilisez un fournisseur local ou réduisez la classification du document.";

/**
 * Nature d'un fournisseur : attribut EXPLICITE posé par un administrateur
 * (`ai_providers.locality`). Jamais déduite du nom d'hôte, qu'un relais, un
 * tunnel ou un modèle « cloud » d'un serveur local rend trompeur. Toute valeur
 * absente ou inconnue vaut « cloud » (fail-closed).
 */
export function parseLocality(value: unknown): ProviderLocality {
  return value === "local" ? "local" : "cloud";
}

/** Nature d'un fournisseur de la base : anthropic et mistral sont toujours hébergés. */
export function providerLocality(input: {
  connectorType: string;
  locality: unknown;
}): ProviderLocality {
  if (input.connectorType === "anthropic" || input.connectorType === "mistral") return "cloud";
  return parseLocality(input.locality);
}

/** Repli ENV : cloud, sauf déclaration explicite `AI_PROVIDER_LOCALITY=local`. */
export function envProviderLocality(): ProviderLocality {
  return parseLocality(process.env.AI_PROVIDER_LOCALITY);
}

export function maxClassificationForLocality(locality: ProviderLocality): ClassificationLevel {
  return CEILING[locality];
}

export function isClassificationAllowed(classification: string, locality: ProviderLocality): boolean {
  const level = ORDER.indexOf(classification as ClassificationLevel);
  if (level === -1) return locality === "local";
  return level <= ORDER.indexOf(CEILING[locality]);
}

/** Niveaux refusés pour cette nature de fournisseur (pour les filtres SQL). */
export function classificationsAbove(locality: ProviderLocality): ClassificationLevel[] {
  return ORDER.slice(ORDER.indexOf(CEILING[locality]) + 1);
}
