import type { ZodError } from "zod";

/** Premier message d'erreur zod préfixé de son chemin ("cells.0 : message"), pour les erreurs 400 de l'API. */
export function issueMessage(error: ZodError, fallback: string): string {
  const issue = error.issues[0];
  if (!issue) return fallback;
  const path = issue.path.join(".");
  return path ? `${path} : ${issue.message}` : issue.message;
}
