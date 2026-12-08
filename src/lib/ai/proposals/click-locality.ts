import type { ProviderLocality } from "@/lib/ai/classification-policy";

/**
 * Nature de fournisseur portée par le contexte des chemins « au clic » des propositions (relecture, apply, undo,
 * recompute) : aucun modèle n'y est appelé et aucun contenu n'y part vers un fournisseur. Le plafond de
 * classification (V14.2.3, R6) protège ce qui est envoyé à un modèle, il ne s'applique pas ici. Ces chemins ne
 * revérifient que le droit de l'utilisateur sur la base. « local » (plafond « secret ») ne retranche rien :
 * « cloud » refuserait à tort d'appliquer ou d'annuler une proposition créée via un fournisseur local sur une base
 * classifiée.
 */
export const CLICK_LOCALITY: ProviderLocality = "local";
