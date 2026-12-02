import { parseJson } from "@/lib/api/parse-json";
import { z } from "zod";
import { NextResponse, type NextRequest } from "next/server";
import { accessErrorResponse, isUuid, notFound, sessionScope } from "@/lib/ai/proposals/route-utils";
import {
  deleteConversation,
  getOwnConversation,
  loadMessages,
  renameConversation,
} from "@/lib/ai/cinder/history/store";
import { normalizeTitle } from "@/lib/ai/cinder/history/title";
import { TITLE_MAX_CHARS } from "@/lib/ai/cinder/history/limits";
import { checkRateLimitAsync, RATE_LIMITS } from "@/lib/rate-limit";

const HAS_VISIBLE = /[^\s\u200C\u200D]/;

type Ctx = { params: Promise<{ id: string }> };

type Guard =
  | { ok: false; response: NextResponse }
  | { ok: true; id: string; scope: { orgId: string; userId: string } };

async function guard(req: NextRequest, ctx: Ctx): Promise<Guard> {
  const { user, orgId } = await sessionScope(req);
  const rl = await checkRateLimitAsync(`ai-conversations:${user.id}`, RATE_LIMITS.search);
  if (!rl.success) {
    return { ok: false, response: NextResponse.json({ error: "Trop de requêtes" }, { status: 429 }) };
  }
  const { id } = await ctx.params;
  if (!isUuid(id)) return { ok: false, response: notFound() };
  return { ok: true, id, scope: { orgId, userId: user.id } };
}

export async function GET(req: NextRequest, ctx: Ctx): Promise<NextResponse> {
  try {
    const g = await guard(req, ctx);
    if (!g.ok) return g.response;
    const conv = await getOwnConversation({ id: g.id, ...g.scope });
    if (!conv) return notFound();
    const messages = await loadMessages({ conversationId: g.id, ...g.scope });
    // Une conversation a toujours au moins un message : liste vide = supprimée entre les deux lectures.
    if (messages.length === 0 && !(await getOwnConversation({ id: g.id, ...g.scope }))) return notFound();
    return NextResponse.json({ id: conv.id, title: conv.title, messages });
  } catch (e) {
    return accessErrorResponse(e);
  }
}

const renameSchema = z.object({ title: z.string().max(2000) }).strict();

export async function PATCH(req: NextRequest, ctx: Ctx): Promise<NextResponse> {
  try {
    const g = await guard(req, ctx);
    if (!g.ok) return g.response;
    const conv = await getOwnConversation({ id: g.id, ...g.scope });
    if (!conv) return notFound();
    const parsed = await parseJson(req, renameSchema);
    if (!parsed.ok) return parsed.response;
    const title = normalizeTitle(parsed.data.title);
    if (!title || !HAS_VISIBLE.test(title) || Array.from(title).length > TITLE_MAX_CHARS) {
      return NextResponse.json({ error: "Titre invalide" }, { status: 400 });
    }
    if (!(await renameConversation({ id: g.id, title, ...g.scope }))) return notFound();
    return NextResponse.json({ id: g.id, title });
  } catch (e) {
    return accessErrorResponse(e);
  }
}

export async function DELETE(req: NextRequest, ctx: Ctx): Promise<NextResponse> {
  try {
    const g = await guard(req, ctx);
    if (!g.ok) return g.response;
    if (!(await deleteConversation({ id: g.id, ...g.scope }))) return notFound();
    return NextResponse.json({ ok: true });
  } catch (e) {
    return accessErrorResponse(e);
  }
}
