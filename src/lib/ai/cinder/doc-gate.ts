/**
 * Garde-fou documentaire de Cinder : décide si un hit de la KB est assez
 * pertinent pour fonder une réponse produit.
 */

export const DEFAULT_KB_MIN_RERANK = 0.5;
export const KB_MIN_COSINE_GAP = 0.12;

/** Seuil du reranker, lu à l'appel (CINDER_KB_MIN_RERANK, sinon défaut). */
export function getKbMinRerank(): number {
  const raw = process.env.CINDER_KB_MIN_RERANK;
  if (raw === undefined || raw.trim() === "") return DEFAULT_KB_MIN_RERANK;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : DEFAULT_KB_MIN_RERANK;
}

/** Directive injectée quand la KB ne fonde pas la réponse (doc faible). */
export const PRODUCT_DOCS_WEAK_DIRECTIVE =
  "Aucune documentation pertinente trouvée. Si la question porte sur LorIAx (fonctionnalités, intégrations, hébergement, tarifs), appelle search_help une fois avec une reformulation ; si rien de pertinent, réponds en une ligne, dans la langue du dernier message de l'utilisateur, que ce n'est pas documenté et n'affirme aucune caractéristique du produit. Sinon ignore ce bloc.";

export const THIRD_PARTY_TOOLS: readonly string[] = [
  "salesforce",
  "hubspot",
  "slack",
  "notion",
  "zapier",
  // Formes non ambiguës uniquement : "make", "teams", "monday", "google",
  // "microsoft" nus seraient des mots courants.
  "make.com",
  "integromat",
  "microsoft teams",
  "monday.com",
  "google calendar",
  "google sheets",
  "google workspace",
  "microsoft 365",
  "google drive",
  "gmail",
  "outlook",
  "sharepoint",
  "jira",
  "trello",
  "airtable",
  "stripe",
  "pipedrive",
  "zoho",
  "odoo",
  "dropbox",
  "asana",
  "zendesk",
  "github",
  "gitlab",
];

function normalize(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const TOOL_PATTERNS: { name: string; re: RegExp }[] = THIRD_PARTY_TOOLS.map(
  (name) => ({
    name,
    re: new RegExp(`\\b${escapeRegExp(name).replace(/ /g, "\\s+")}\\b`),
  }),
);

/** Noms d'outils tiers présents dans le texte (mots entiers, ordre de la liste). */
export function findNamedTools(text: string): string[] {
  const t = normalize(text).replace(/\s+/g, " ");
  return TOOL_PATTERNS.filter(({ re }) => re.test(t)).map(({ name }) => name);
}

const WORD_PATTERNS: RegExp[] = [
  /loriax/,
  /\bintegr(?:e|es|er|ez|ation|ations)\b/,
  /connecteur/,
  /compatible/,
  /heberg/,
  /tarif/,
  /\bimport(?:s|er|ez|ation|ations)?\b/,
  /\bapi\b/,
  new RegExp(`\\b(?:${TOOL_PATTERNS.map((p) => p.re.source.slice(2, -2)).join("|")})\\b`),
];

/** Vrai si la question évoque le produit ou un outil tiers (doc nécessaire). */
export function hasProductSignal(question: string): boolean {
  const q = normalize(question);
  return WORD_PATTERNS.some((re) => re.test(q));
}

export type ForcedToolChoice = {
  toolChoice: { type: "tool"; toolName: "search_help" };
};

/** Au premier pas, force search_help si la doc est faible et la question produit. */
export function decideStepOptions(args: {
  stepNumber: number;
  confident: boolean;
  question: string;
  hasSearchHelp: boolean;
}): ForcedToolChoice | undefined {
  if (
    args.stepNumber === 0 &&
    !args.confident &&
    args.hasSearchHelp &&
    hasProductSignal(args.question)
  ) {
    return { toolChoice: { type: "tool", toolName: "search_help" } };
  }
  return undefined;
}

export type DocGateSignal = "rerank" | "cosine-gap" | "lexical";

export type DocGateHit = {
  title: string | null;
  chunkText: string;
  score: number;
  rerankScore: number | null;
  candidateMeanScore: number | null;
};

export interface DocGateVerdict<T extends DocGateHit> {
  confident: boolean;
  relevant: T[];
  signal: DocGateSignal | null;
  reason: string;
  bestRerankScore: number | null;
  missingTools: string[];
}

const EPSILON = 1e-9;

/** Verdict : la KB fonde-t-elle vraiment la réponse à cette question ? */
export function evaluateDocGate<T extends DocGateHit>(
  question: string,
  hits: T[],
): DocGateVerdict<T> {
  if (hits.length === 0) {
    return {
      confident: false,
      relevant: [],
      signal: null,
      reason: "no-hits",
      bestRerankScore: null,
      missingTools: [],
    };
  }

  const rerankScores = hits
    .map((h) => h.rerankScore)
    .filter((s): s is number => s !== null);
  const bestRerankScore = rerankScores.length ? Math.max(...rerankScores) : null;

  let signal: DocGateSignal;
  let relevant: T[];
  let reason: string;
  if (rerankScores.length > 0) {
    signal = "rerank";
    const min = getKbMinRerank();
    relevant = hits.filter((h) => h.rerankScore !== null && h.rerankScore >= min);
    reason = relevant.length ? "rerank-relevant" : "rerank-below-threshold";
  } else if (hits.every((h) => h.score === 0)) {
    signal = "lexical";
    relevant = hits;
    reason = "lexical-match";
  } else {
    signal = "cosine-gap";
    // Meilleur score des hits (pas forcément triés), moyenne commune à tous.
    const top1 = Math.max(...hits.map((h) => h.score));
    const mean = hits.find((h) => h.candidateMeanScore !== null)?.candidateMeanScore ?? null;
    const ok = mean !== null && top1 - mean >= KB_MIN_COSINE_GAP - EPSILON;
    relevant = ok ? hits : [];
    reason = ok ? "cosine-gap" : "cosine-gap-too-small";
  }

  let missingTools: string[] = [];
  if (relevant.length > 0) {
    const named = findNamedTools(question);
    if (named.length > 0) {
      const documented = relevant.some((h) => {
        const found = findNamedTools(`${h.title ?? ""} ${h.chunkText}`);
        return named.some((n) => found.includes(n));
      });
      if (!documented) {
        relevant = [];
        missingTools = named;
        reason = "tool-not-documented";
      }
    }
  }

  return {
    confident: relevant.length > 0,
    relevant,
    signal,
    reason,
    bestRerankScore,
    missingTools,
  };
}
