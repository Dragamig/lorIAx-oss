const MAX_LINE = 300;

// Same cleaning as src/lib/ai/cinder/page-context.ts, copied because that module is server-only.
function clean(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
}

/** Builds the `context` string sent to /api/ai/chat: route and title only, never page content. */
export function buildPageContext(route: string, title: string): string {
  const r = clean(route);
  const t = clean(title);
  if (!r) return "";
  return (t ? `${r} (${t})` : r).slice(0, MAX_LINE);
}
