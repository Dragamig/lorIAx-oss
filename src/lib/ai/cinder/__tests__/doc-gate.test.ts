import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decideStepOptions,
  evaluateDocGate,
  findNamedTools,
  getKbMinRerank,
  hasProductSignal,
  type DocGateHit,
} from "../doc-gate";

function hit(over: Partial<DocGateHit> = {}): DocGateHit {
  return {
    title: "Titre",
    chunkText: "Texte du passage",
    score: 0.7,
    rerankScore: null,
    candidateMeanScore: null,
    ...over,
  };
}

describe("getKbMinRerank", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("utilise 0.5 par défaut", () => {
    expect(getKbMinRerank()).toBe(0.5);
  });

  it("surcharge par CINDER_KB_MIN_RERANK", () => {
    vi.stubEnv("CINDER_KB_MIN_RERANK", "0.7");
    expect(getKbMinRerank()).toBe(0.7);
  });

  it.each(["", "abc", "2", "-1"])("valeur invalide %j : défaut", (v) => {
    vi.stubEnv("CINDER_KB_MIN_RERANK", v);
    expect(getKbMinRerank()).toBe(0.5);
  });
});

describe("findNamedTools", () => {
  it("normalise la casse", () => {
    expect(findNamedTools("SALESFORCE")).toEqual(["salesforce"]);
  });

  it("espaces multiples, ordre de la liste", () => {
    expect(findNamedTools("Google  Drive")).toEqual(["google drive"]);
  });

  it.each(["makeup", "remake", "teamsters"])(
    "mots entiers uniquement : %s",
    (t) => {
      expect(findNamedTools(t)).toEqual([]);
    },
  );

  it("noms ambigus non détectés", () => {
    expect(findNamedTools("how do I make a kanban board")).toEqual([]);
    expect(findNamedTools("Mes teams lundi")).toEqual([]);
  });

  it("formes non ambiguës détectées", () => {
    expect(findNamedTools("sync with Make.com")).toEqual(["make.com"]);
    expect(findNamedTools("via make.com ?")).toEqual(["make.com"]);
    expect(findNamedTools("Microsoft Teams")).toEqual(["microsoft teams"]);
  });

  it("plusieurs outils sans doublon", () => {
    expect(findNamedTools("Slack, Zapier")).toEqual(["slack", "zapier"]);
    expect(findNamedTools("slack slack")).toEqual(["slack"]);
  });
});

describe("evaluateDocGate", () => {
  it("aucun hit", () => {
    const v = evaluateDocGate("q", []);
    expect(v.confident).toBe(false);
    expect(v.signal).toBeNull();
    expect(v.reason).toBe("no-hits");
  });

  it("reranker : kanban confiant", () => {
    const v = evaluateDocGate("Comment créer un tableau kanban ?", [
      hit({ rerankScore: 0.996 }),
      hit({ rerankScore: 0.981 }),
    ]);
    expect(v.confident).toBe(true);
    expect(v.signal).toBe("rerank");
    expect(v.relevant).toHaveLength(2);
    expect(v.bestRerankScore).toBe(0.996);
  });

  it("reranker : Salesforce non confiant", () => {
    const v = evaluateDocGate("Salesforce ?", [
      hit({ rerankScore: 0.03 }),
      hit({ rerankScore: 0.001 }),
    ]);
    expect(v.confident).toBe(false);
    expect(v.relevant).toEqual([]);
    expect(v.signal).toBe("rerank");
  });

  it("reranker : crêpes non confiant", () => {
    const v = evaluateDocGate("Recette de crêpes", [
      hit({ rerankScore: 0.001 }),
      hit({ rerankScore: 0.001 }),
    ]);
    expect(v.confident).toBe(false);
  });

  it("reranker : mot de passe, un seul pertinent", () => {
    const v = evaluateDocGate("Changer mon mot de passe", [
      hit({ rerankScore: 0.981 }),
      hit({ rerankScore: 0.223 }),
    ]);
    expect(v.confident).toBe(true);
    expect(v.relevant).toHaveLength(1);
  });

  it("reranker : frontière 0.5", () => {
    expect(evaluateDocGate("q", [hit({ rerankScore: 0.5 })]).relevant).toHaveLength(1);
    expect(evaluateDocGate("q", [hit({ rerankScore: 0.4999 })]).relevant).toHaveLength(0);
  });

  it("hit complété sans score : écarté", () => {
    const v = evaluateDocGate("q", [
      hit({ rerankScore: 0.9 }),
      hit({ rerankScore: null }),
    ]);
    expect(v.relevant).toHaveLength(1);
  });

  it("outil nommé présent dans le texte : confiant", () => {
    const v = evaluateDocGate("Intégration Zapier ?", [
      hit({ rerankScore: 0.987, chunkText: "Connectez LorIAx avec Zapier." }),
    ]);
    expect(v.confident).toBe(true);
    expect(v.missingTools).toEqual([]);
  });

  it("outil nommé absent : non confiant malgré le reranker", () => {
    const v = evaluateDocGate("Intégration Slack ?", [
      hit({
        rerankScore: 0.998,
        title: "Calendrier",
        chunkText: "Créer une réunion en visio.",
      }),
    ]);
    expect(v.confident).toBe(false);
    expect(v.relevant).toEqual([]);
    expect(v.missingTools).toEqual(["slack"]);
    expect(v.reason).toBe("tool-not-documented");
  });

  it("outil nommé dans le titre seulement : confiant", () => {
    const v = evaluateDocGate("Intégration Slack ?", [
      hit({ rerankScore: 0.9, title: "Notifications Slack", chunkText: "Voir ci-dessous." }),
    ]);
    expect(v.confident).toBe(true);
  });

  it("cosinus : écart exact 0.12 confiant", () => {
    const v = evaluateDocGate("q", [hit({ score: 0.8, candidateMeanScore: 0.68 })]);
    expect(v.confident).toBe(true);
    expect(v.signal).toBe("cosine-gap");
    expect(v.relevant).toHaveLength(1);
  });

  it("cosinus : hits non triés, meilleur score pris", () => {
    const v = evaluateDocGate("q", [
      hit({ score: 0.7, candidateMeanScore: 0.68 }),
      hit({ score: 0.8, candidateMeanScore: 0.68 }),
    ]);
    expect(v.confident).toBe(true);
    expect(v.signal).toBe("cosine-gap");
  });

  it("verbe make sans outil nommé : reste confiant", () => {
    const v = evaluateDocGate("how do I make a kanban board", [
      hit({ rerankScore: 0.99, chunkText: "Créer un tableau kanban." }),
    ]);
    expect(v.confident).toBe(true);
    expect(v.missingTools).toEqual([]);
  });

  it("cosinus : écart 0.11 non confiant", () => {
    const v = evaluateDocGate("q", [hit({ score: 0.79, candidateMeanScore: 0.68 })]);
    expect(v.confident).toBe(false);
    expect(v.signal).toBe("cosine-gap");
    expect(v.relevant).toEqual([]);
  });

  it("cosinus : moyenne nulle non confiant", () => {
    const v = evaluateDocGate("q", [hit({ score: 0.9, candidateMeanScore: null })]);
    expect(v.confident).toBe(false);
    expect(v.signal).toBe("cosine-gap");
  });

  it("lexical : scores à 0", () => {
    const v = evaluateDocGate("q", [hit({ score: 0 }), hit({ score: 0 })]);
    expect(v.signal).toBe("lexical");
    expect(v.confident).toBe(true);
    expect(v.relevant).toHaveLength(2);
  });
});

describe("hasProductSignal", () => {
  it.each([
    "Est-ce que LorIAx s'intègre avec Salesforce ?",
    "Quels sont vos tarifs ?",
    "Où est l'hébergement des données ?",
    "Y a-t-il une API publique ?",
    "Puis-je faire un import CSV ?",
    "Un connecteur pour Slack existe ?",
    "Est-ce compatible avec Google Drive ?",
    "Intégration HubSpot possible",
    "EST-CE QUE ÇA SE CONNECTE A NOTION",
    "Comment importer mes contacts ?",
    "import CSV",
    "Ça s'intègre à mon agenda ?",
    "Puis-je intégrer mon agenda ?",
    "Intégration HubSpot possible",
    "Ça marche avec Google Sheets ?",
  ])("vrai : %s", (q) => {
    expect(hasProductSignal(q)).toBe(true);
  });

  it.each([
    "Rédige un mail de relance",
    "Combien de lignes dans ma base clients ?",
    "Fais un résumé rapide",
    "Je veux un plan rapide pour demain",
    "Rédige un mail important",
    "n'importe quoi",
    "Résume l'intégralité du document",
    "vérifie l'intégrité des données",
    "quelle importance ?",
  ])("faux : %s", (q) => {
    expect(hasProductSignal(q)).toBe(false);
  });
});

describe("decideStepOptions", () => {
  const base = {
    stepNumber: 0,
    confident: false,
    question: "Est-ce que LorIAx s'intègre avec Salesforce ?",
    hasSearchHelp: true,
  };

  it("force search_help au pas 0 quand la doc est faible", () => {
    expect(decideStepOptions(base)).toEqual({
      toolChoice: { type: "tool", toolName: "search_help" },
    });
  });

  it("undefined si confiant", () => {
    expect(decideStepOptions({ ...base, confident: true })).toBeUndefined();
  });

  it("undefined après le premier pas", () => {
    expect(decideStepOptions({ ...base, stepNumber: 1 })).toBeUndefined();
  });

  it("undefined sans signal produit", () => {
    expect(
      decideStepOptions({ ...base, question: "Rédige un mail de relance" }),
    ).toBeUndefined();
    expect(
      decideStepOptions({
        ...base,
        question: "Combien de lignes dans ma base clients ?",
      }),
    ).toBeUndefined();
  });

  it("undefined sans outil search_help", () => {
    expect(decideStepOptions({ ...base, hasSearchHelp: false })).toBeUndefined();
  });
});
